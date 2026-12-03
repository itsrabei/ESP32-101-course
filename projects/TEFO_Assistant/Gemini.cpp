#include "Gemini.h"
#include "ModelPreference.h"
#include <HTTPClient.h>
#include <NetworkClientSecure.h>
#include <vector>
#include <time.h>
#include "mbedtls/base64.h"
#include "PsramJson.h"
#include "config.h"
#include "secrets.h"
#include "SystemPrompt.h"
#include "YouSearch.h"
#include "Audio.h"
#include "Display.h"

namespace {

struct Turn {
  String user;
  String model;
};

struct ToolCall {
  String id;
  String query;
};

std::vector<Turn> history;
String err;
String ttsVoice = GEMINI_TTS_VOICE;
const char AudioMark[] = "@@TEFO_AUDIO@@";

// Persistent TLS client + HTTP keep-alive connection to generativelanguage.googleapis.com
// eliminates ~1.0-1.6 s of redundant TLS 1.3 ECDHE handshakes across tool rounds & TTS!
NetworkClientSecure geminiClient;
HTTPClient geminiHttp;
bool geminiClientConfigured = false;

const char *const ChatModels[] = {
  GEMINI_CHAT_MODEL,
  "gemini-3.8-flash",
  "gemini-3.5-flash",
  "gemini-3.6-flash"
};

const char *const TtsModels[] = {
  GEMINI_TTS_MODEL,
  "gemini-3.8-flash-tts",
  "gemini-2.5-flash-preview-tts",
  "gemini-3.1-flash-tts-preview"
};

bool isRetryableStatus(int code) {
  return code < 0 || code == 404 || code == 408 || code == 429 ||
         code == 500 || code == 502 || code == 503 || code == 504;
}

uint32_t getLe32(const uint8_t *p) {
  return uint32_t(p[0]) | (uint32_t(p[1]) << 8) |
         (uint32_t(p[2]) << 16) | (uint32_t(p[3]) << 24);
}

// ---------------------------------------------------------------------
// Streams the TTS JSON response and base64-decodes the "data" field
// directly into PSRAM, handling escapes, whitespace, and unpadded tails.
// ---------------------------------------------------------------------
class Base64PcmSink : public Stream {
 public:
  Base64PcmSink(uint8_t *dst, size_t cap) : dst_(dst), cap_(cap) {}

  void reset() {
    len_ = 0; truncated_ = false; state_ = Seek;
    match_ = 0; quad_ = 0; n_ = 0; pad_ = 0; esc_ = false;
  }

  size_t write(uint8_t c) override { feed(c); return 1; }
  size_t write(const uint8_t *b, size_t n) override {
    for (size_t i = 0; i < n; ++i) feed(b[i]);
    return n;
  }
  int available() override { return 0; }
  int read() override { return -1; }
  int peek() override { return -1; }

  size_t bytes() const { return len_; }
  bool truncated() const { return truncated_; }

 private:
  enum State { Seek, Colon, Quote, Data, Done };

  static int8_t decode(uint8_t c) {
    if (c >= 'A' && c <= 'Z') return c - 'A';
    if (c >= 'a' && c <= 'z') return c - 'a' + 26;
    if (c >= '0' && c <= '9') return c - '0' + 52;
    if (c == '+' || c == '-') return 62;
    if (c == '/' || c == '_') return 63;
    return -1;
  }

  void out(uint8_t b) {
    if (len_ < cap_) dst_[len_++] = b;
    else truncated_ = true;
  }

  void flushPartial() {
    if (n_ == 2) {
      out((quad_ >> 4) & 0xFF);
    } else if (n_ == 3) {
      out((quad_ >> 10) & 0xFF);
      out((quad_ >> 2) & 0xFF);
    }
    quad_ = 0; n_ = 0; pad_ = 0;
  }

  void pushBase64Char(uint8_t c) {
    if (c == '=') { pad_++; c = 'A'; }
    const int8_t v = decode(c);
    if (v < 0) return;
    quad_ = (quad_ << 6) | uint32_t(v);
    if (++n_ == 4) {
      out((quad_ >> 16) & 0xFF);
      if (pad_ < 2) out((quad_ >> 8) & 0xFF);
      if (pad_ < 1) out(quad_ & 0xFF);
      quad_ = 0; n_ = 0; pad_ = 0;
    }
  }

  void feed(uint8_t c) {
    static const char key[] = "\"data\"";
    switch (state_) {
      case Seek:
        if (c == uint8_t(key[match_])) {
          if (++match_ == sizeof(key) - 1) { state_ = Colon; match_ = 0; }
        } else {
          match_ = (c == '"') ? 1 : 0;
        }
        break;
      case Colon:
        if (c == ':') state_ = Quote;
        else if (!isspace(c)) { state_ = Seek; match_ = (c == '"') ? 1 : 0; }
        break;
      case Quote:
        if (c == '"') state_ = Data;
        else if (!isspace(c)) { state_ = Seek; match_ = (c == '"') ? 1 : 0; }
        break;
      case Data: {
        if (esc_) {
          esc_ = false;
          if (c == '/') pushBase64Char('/');
          break;
        }
        if (c == '\\') { esc_ = true; break; }
        if (c == '"') { flushPartial(); state_ = Done; break; }
        pushBase64Char(c);
        break;
      }
      case Done:
        break;
    }
  }

  uint8_t *dst_;
  size_t cap_;
  size_t len_ = 0;
  bool truncated_ = false;
  State state_ = Seek;
  size_t match_ = 0;
  uint32_t quad_ = 0;
  int n_ = 0;
  int pad_ = 0;
  bool esc_ = false;
};

// Writes small/medium JSON HTTP responses into PSRAM without String::realloc thrashing.
class PsramRespSink : public Stream {
 public:
  explicit PsramRespSink(size_t maxCap = 65536) : cap_(maxCap) {
    buf_ = static_cast<char *>(ps_malloc(cap_ + 1));
  }
  ~PsramRespSink() override { free(buf_); }

  void reset() { len_ = 0; if (buf_) buf_[0] = '\0'; }
  size_t write(uint8_t c) override {
    if (buf_ && len_ < cap_) { buf_[len_++] = char(c); buf_[len_] = '\0'; }
    return 1;
  }
  size_t write(const uint8_t *b, size_t n) override {
    if (buf_ && len_ < cap_) {
      const size_t copyN = min(n, cap_ - len_);
      memcpy(buf_ + len_, b, copyN);
      len_ += copyN;
      buf_[len_] = '\0';
    }
    return n;
  }
  int available() override { return 0; }
  int read() override { return -1; }
  int peek() override { return -1; }

  char *c_str() { return buf_; }
  size_t length() const { return len_; }

 private:
  char *buf_ = nullptr;
  size_t cap_ = 0;
  size_t len_ = 0;
};

String buildSystemPrompt() {
  String p(SYSTEM_PROMPT_TEMPLATE);
  char when[64];
  const time_t now = time(nullptr);
  if (now > 1700000000) {
    struct tm t;
    localtime_r(&now, &t);
    strftime(when, sizeof(when), "%A %d %B %Y, %H:%M", &t);
  } else {
    strcpy(when, "unknown (clock not synchronised yet)");
  }
  p.replace("{NAME}", ASSISTANT_NAME);
  p.replace("{OWNER}", OWNER_NAME);
  p.replace("{LOCATION}", OWNER_LOCATION);
  p.replace("{EMERGENCY}", EMERGENCY_NUMBERS);
  p.replace("{DATETIME}", when);
  p.trim();
  return p;
}

String describeError(int code, const char *resp) {
  if (code < 0) return String("connection error: ") + HTTPClient::errorToString(code);
  if (resp && *resp) {
    JsonDocument d(PsramJsonAllocator::instance());
    if (!deserializeJson(d, resp)) {
      const char *msg = d["error"]["message"] | (const char *)nullptr;
      if (msg) return "HTTP " + String(code) + ": " + msg;
    }
    String s(resp);
    return "HTTP " + String(code) + ": " + s.substring(0, 200);
  }
  return "HTTP " + String(code);
}

int postGeminiOnce(const char *model, const uint8_t *body, size_t len,
                   PsramRespSink &respSink, uint16_t timeoutMs, Stream *audioSink) {
  if (!geminiClientConfigured) {
    geminiClient.setInsecure();
    geminiHttp.setReuse(true);
    geminiClientConfigured = true;
  }
  geminiHttp.setConnectTimeout(12000);
  geminiHttp.setTimeout(timeoutMs);

  const String url = String("https://generativelanguage.googleapis.com/v1beta/models/") +
                     model + ":generateContent";
  if (!geminiHttp.begin(geminiClient, url)) return HTTPC_ERROR_CONNECTION_REFUSED;
  geminiHttp.addHeader("Content-Type", "application/json");
  geminiHttp.addHeader("x-goog-api-key", GEMINI_API_KEY);

  int code = geminiHttp.POST(const_cast<uint8_t *>(body), len);
  if (code == 200 && audioSink) {
    const int wr = geminiHttp.writeToStream(audioSink);
    if (wr < 0) code = wr;
  } else if (code > 0) {
    respSink.reset();
    const int wr = geminiHttp.writeToStream(&respSink);
    if (wr < 0 && code == 200) code = wr;
  }
  if (code < 0) {
    geminiHttp.end();
    geminiClient.stop();
  }
  return code;
}

// Automatically retries once if Google closed an idle HTTP keep-alive socket.
int postGemini(const char *model, const uint8_t *body, size_t len,
               PsramRespSink &respSink, uint16_t timeoutMs, Stream *audioSink = nullptr) {
  int code = postGeminiOnce(model, body, len, respSink, timeoutMs, audioSink);
  if (code < 0) {
    if (audioSink) static_cast<Base64PcmSink *>(audioSink)->reset();
    code = postGeminiOnce(model, body, len, respSink, timeoutMs, audioSink);
  }
  return code;
}

// Serialises JSON directly into PSRAM (zero String reallocs) and splices base64 audio.
uint8_t *buildBody(JsonDocument &doc, const uint8_t *wav, size_t wavBytes, size_t &len) {
  const size_t rawJsonLen = measureJson(doc);
  char *rawJson = static_cast<char *>(ps_malloc(rawJsonLen + 1));
  if (!rawJson) return nullptr;
  serializeJson(doc, rawJson, rawJsonLen + 1);

  if (!wav) {
    len = rawJsonLen;
    return reinterpret_cast<uint8_t *>(rawJson);
  }

  // Locate the last occurrence of AudioMark (in the current user turn, not history)
  const size_t markLen = strlen(AudioMark);
  char *found = nullptr;
  for (char *p = strstr(rawJson, AudioMark); p != nullptr; p = strstr(p + markLen, AudioMark)) {
    found = p;
  }
  if (!found) {
    len = rawJsonLen;
    return reinterpret_cast<uint8_t *>(rawJson);
  }

  const size_t markOffset = size_t(found - rawJson);
  const size_t b64Len = 4 * ((wavBytes + 2) / 3);
  len = rawJsonLen - markLen + b64Len;

  uint8_t *buf = static_cast<uint8_t *>(ps_malloc(len + 1));
  if (!buf) {
    free(rawJson);
    return nullptr;
  }
  memcpy(buf, rawJson, markOffset);
  size_t written = 0;
  mbedtls_base64_encode(buf + markOffset, b64Len + 1, &written, wav, wavBytes);
  memcpy(buf + markOffset + b64Len, rawJson + markOffset + markLen,
         rawJsonLen - markOffset - markLen);
  buf[len] = '\0';
  free(rawJson);
  return buf;
}

void addTextTurn(JsonArray contents, const char *role, const String &text) {
  JsonObject t = contents.add<JsonObject>();
  t["role"] = role;
  t["parts"][0]["text"] = text;
}

// Case-insensitive [HEARD]...[/HEARD] & legacy HEARD: splitter.
void splitHeardAndReply(String raw, String &heard, String &spoken) {
  raw.trim();
  String upper = raw;
  upper.toUpperCase();

  const int openTag = upper.indexOf("[HEARD]");
  const int closeTag = (openTag >= 0) ? upper.indexOf("[/HEARD]", openTag + 7) : -1;
  if (openTag >= 0 && closeTag > openTag) {
    heard = raw.substring(openTag + 7, closeTag);
    heard.trim();
    spoken = raw.substring(closeTag + 8);
    spoken.trim();
    return;
  }
  if (openTag >= 0 && closeTag < 0) {
    const int start = openTag + 7;
    const int nl = raw.indexOf('\n', start);
    heard = raw.substring(start, nl < 0 ? raw.length() : nl);
    heard.trim();
    spoken = nl < 0 ? String() : raw.substring(nl + 1);
    spoken.trim();
    return;
  }

  if (upper.startsWith("HEARD:")) {
    String rest = raw.substring(6);
    rest.trim();
    const int nl = rest.indexOf('\n');
    if (nl >= 0) {
      heard = rest.substring(0, nl);
      heard.trim();
      spoken = rest.substring(nl + 1);
      spoken.trim();
      return;
    }
    if (rest.startsWith("(unclear)")) {
      heard = "(unclear)";
      spoken = rest.substring(9);
      spoken.trim();
      return;
    }
  }
  spoken = raw;
}

String cleanForSpeech(String s) {
  // Case-insensitive strip of any residual [heard] / [/heard] tags
  while (true) {
    String u = s;
    u.toUpperCase();
    int p = u.indexOf("[HEARD]");
    if (p >= 0) { s.remove(p, 7); continue; }
    p = u.indexOf("[/HEARD]");
    if (p >= 0) { s.remove(p, 8); continue; }
    break;
  }
  s.replace("**", "");
  s.replace("*", "");
  s.replace("#", "");
  s.replace("`", "");
  s.trim();
  return s;
}

bool isNoiseMarker(const String &s) {
  if (s.isEmpty()) return true;
  if (s.startsWith("(") && s.endsWith(")")) return true;
  return s.equalsIgnoreCase("unclear");
}

// Strips RIFF/WAVE headers & trailing C2PA provenance chunks safely (64-bit step guard,
// chunkSize==0 support, and memmove byte-alignment for odd offsets).
void unwrapWavOrPcm(uint8_t *buf, size_t totalBytes,
                    const int16_t *&pcm, size_t &frames, uint32_t &sampleRate) {
  sampleRate = TTS_SAMPLE_RATE;
  size_t pcmOffset = 0;
  size_t pcmBytes = totalBytes;
  bool foundDataChunk = false;

  if (totalBytes >= 44 && memcmp(buf, "RIFF", 4) == 0 && memcmp(buf + 8, "WAVE", 4) == 0) {
    size_t pos = 12;
    while (pos + 8 <= totalBytes) {
      const uint32_t chunkSize = getLe32(buf + pos + 4);
      if (memcmp(buf + pos, "fmt ", 4) == 0 && chunkSize >= 16 && pos + 24 <= totalBytes) {
        const uint32_t rate = getLe32(buf + pos + 12);
        if (rate >= 8000 && rate <= 48000) sampleRate = rate;
      } else if (memcmp(buf + pos, "data", 4) == 0) {
        pcmOffset = pos + 8;
        const size_t avail = totalBytes - pcmOffset;
        pcmBytes = (chunkSize == 0 || chunkSize > avail) ? avail : size_t(chunkSize);
        foundDataChunk = true;
        break;
      }
      const uint64_t step = 8ULL + uint64_t(chunkSize) + uint64_t(chunkSize & 1U);
      if (step > totalBytes - pos) break;
      pos += size_t(step);
    }
    if (!foundDataChunk) {
      pcmOffset = 44;
      pcmBytes = totalBytes - 44;
    }
  }

  pcmBytes &= ~size_t(1);
  if ((pcmOffset & 1) && pcmBytes > 0) {
    memmove(buf, buf + pcmOffset, pcmBytes);
    pcmOffset = 0;
  }
  pcm = reinterpret_cast<const int16_t *>(buf + pcmOffset);
  frames = pcmBytes / 2;
}

}  // namespace

namespace Gemini {

bool ask(const uint8_t *wav, size_t wavBytes, const String &text,
         String &heard, String &reply) {
  err = "";
  heard = "";
  reply = "";

  JsonDocument doc(PsramJsonAllocator::instance());
  doc["systemInstruction"]["parts"][0]["text"] = buildSystemPrompt();

  JsonArray contents = doc["contents"].to<JsonArray>();
  for (const Turn &t : history) {
    addTextTurn(contents, "user", t.user);
    addTextTurn(contents, "model", t.model);
  }

  JsonObject userTurn = contents.add<JsonObject>();
  userTurn["role"] = "user";
  JsonArray parts = userTurn["parts"].to<JsonArray>();
  if (wav) {
    JsonObject inl = parts.add<JsonObject>()["inlineData"].to<JsonObject>();
    inl["mimeType"] = "audio/wav";
    inl["data"] = AudioMark;
  } else {
    parts.add<JsonObject>()["text"] = text;
  }

  const bool hasSearchKey = YOU_API_KEY[0] != '\0' && strncmp(YOU_API_KEY, "YOUR_", 5) != 0;
  if (hasSearchKey) {
    JsonObject fn = doc["tools"][0]["functionDeclarations"][0].to<JsonObject>();
    fn["name"] = "web_search";
    fn["description"] =
      "Search the live web with You.com. Returns titles, dates, sources and "
      "snippets of the top results. Call this FIRST for weather, news, prices, "
      "prayer times, sports, schedules, or any current/uncertain fact.";
    JsonObject params = fn["parameters"].to<JsonObject>();
    params["type"] = "OBJECT";
    params["properties"]["query"]["type"] = "STRING";
    params["properties"]["query"]["description"] =
      "Short, focused English search query including place and date when relevant.";
    params["required"][0] = "query";
    if (wav) {
      JsonObject transcript = params["properties"]["transcript"].to<JsonObject>();
      transcript["type"] = "STRING";
      transcript["description"] = "Full verbatim transcription of the user's voice message in its original language.";
      params["required"][1] = "transcript";
    }
  }

  JsonObject gen = doc["generationConfig"].to<JsonObject>();
  gen["temperature"] = 0.7;
  gen["maxOutputTokens"] = MAX_REPLY_TOKENS;
  gen["thinkingConfig"]["thinkingBudget"] = 0;

  const char *lockedModel = nullptr;
  static ModelPreference chatPreference;
  const uint8_t *roundAudio = wav;
  String answer;
  String savedHeard;
  PsramRespSink respSink(65536);

  for (int round = 0; round <= MAX_TOOL_ROUNDS; ++round) {
    if (round == MAX_TOOL_ROUNDS && hasSearchKey) {
      doc["toolConfig"]["functionCallingConfig"]["mode"] = "NONE";
    }

    size_t len = 0;
    uint8_t *body = buildBody(doc, roundAudio, wavBytes, len);
    if (!body) { err = "out of memory building request"; return false; }

    int code = -1;
    int primaryFailCode = 0;
    const uint32_t t0 = millis();

    if (lockedModel) {
      code = postGemini(lockedModel, body, len, respSink, 25000);
      if (code != 200 && isRetryableStatus(code)) {
        delay(250);
        code = postGemini(lockedModel, body, len, respSink, 25000);
      }
      primaryFailCode = code;
    } else {
      const size_t nModels = sizeof(ChatModels) / sizeof(ChatModels[0]);
      const size_t first = chatPreference.first(millis());
      for (size_t attempt = 0; attempt < nModels; ++attempt) {
        const size_t m = ModelPreference::index(attempt, first);
        if (m > 0 && strcmp(ChatModels[m], ChatModels[0]) == 0) continue;
        code = postGemini(ChatModels[m], body, len, respSink, 20000);
        if (code == 200) {
          lockedModel = ChatModels[m];
          chatPreference.remember(m, millis());
          break;
        }
        if (m == 0) primaryFailCode = code;
        Serial.printf("[gemini] %s failed (%d), trying fallback...\n", ChatModels[m], code);
        if (!isRetryableStatus(code)) break;
      }
    }
    free(body);

    if (code != 200) {
      const int issueCode = (primaryFailCode == 429) ? 429 : code;
      if (issueCode == 429) Display::setApiIssue(Display::ApiIssue::Quota);
      else if (issueCode == 400 || issueCode == 401 || issueCode == 403)
        Display::setApiIssue(Display::ApiIssue::AuthKey);
      else Display::setApiIssue(Display::ApiIssue::ApiDown);
      err = describeError(code, respSink.c_str());
      return false;
    }

    JsonDocument r(PsramJsonAllocator::instance());
    if (!respSink.c_str() || deserializeJson(r, respSink.c_str(), respSink.length())) {
      Display::setApiIssue(Display::ApiIssue::ApiDown);
      err = "invalid JSON from Gemini";
      return false;
    }
    Display::clearChatApiIssues();
    Serial.printf("[gemini:%s] round %d, %lu bytes sent per attempt, %d thinking tokens, reply in %lu ms\n",
                  lockedModel ? lockedModel : GEMINI_CHAT_MODEL,
                  round + 1, (unsigned long)len, r["usageMetadata"]["thoughtsTokenCount"] | 0,
                  (unsigned long)(millis() - t0));

    JsonObject content = r["candidates"][0]["content"];
    if (content.isNull() || content["parts"].isNull()) {
      const char *why = r["candidates"][0]["finishReason"] |
                        (r["promptFeedback"]["blockReason"] | "empty response");
      err = String("no answer from Gemini (") + why + ")";
      return false;
    }

    std::vector<ToolCall> calls;
    JsonArray respParts = content["parts"].as<JsonArray>();
    for (JsonObject part : respParts) {
      if (part["thought"] | false) continue;
      if (!part["functionCall"].isNull()) {
        JsonObject fc = part["functionCall"];
        if (roundAudio && savedHeard.isEmpty()) {
          String transcript = fc["args"]["transcript"] | "";
          transcript.trim();
          if (!isNoiseMarker(transcript)) savedHeard = transcript;
        }
        calls.push_back({String(fc["id"] | ""), String(fc["args"]["query"] | "")});
      } else if (part["text"].is<const char *>()) {
        answer += part["text"].as<const char *>();
      }
    }
    if (calls.empty()) break;

    // Preserve any [HEARD]...[/HEARD] emitted in an early tool-call round!
    if (savedHeard.isEmpty() && answer.length() > 0) {
      String tmpH, tmpS;
      splitHeardAndReply(answer, tmpH, tmpS);
      if (tmpH.length()) savedHeard = tmpH;
    }

    if (roundAudio && !isNoiseMarker(savedHeard)) {
      parts[0].clear();
      parts[0]["text"] = savedHeard;
      parts.add<JsonObject>()["text"] = "(Transcript already captured. Return only the spoken answer.)";
      roundAudio = nullptr;
    }
    contents.add(content);
    JsonObject toolTurn = contents.add<JsonObject>();
    toolTurn["role"] = "user";
    JsonArray toolParts = toolTurn["parts"].to<JsonArray>();
    for (const ToolCall &c : calls) {
      Serial.printf("[search] \"%s\"\n", c.query.c_str());
      Display::setState(Display::State::Searching, c.query.c_str());
      const String results = YouSearch::search(c.query, SEARCH_RESULTS);
      JsonObject fr = toolParts.add<JsonObject>()["functionResponse"].to<JsonObject>();
      if (c.id.length()) fr["id"] = c.id;
      fr["name"] = "web_search";
      fr["response"]["query"] = c.query;
      fr["response"]["results"] = results;
    }
    Display::setState(Display::State::Thinking);
    answer = "";
  }

  String spoken;
  splitHeardAndReply(answer, heard, spoken);
  if (heard.isEmpty() && savedHeard.length()) heard = savedHeard;

  reply = cleanForSpeech(spoken);
  if (reply.isEmpty()) { err = "empty reply"; return false; }

  const String userText = wav ? heard : text;
  if (!isNoiseMarker(userText)) {
    history.push_back({userText, reply});
    while (history.size() > HISTORY_TURNS) history.erase(history.begin());
  }
  return true;
}

bool speak(const String &text, const int16_t *&pcm, size_t &frames, uint32_t &sampleRate) {
  err = "";
  pcm = nullptr;
  frames = 0;

  JsonDocument doc(PsramJsonAllocator::instance());
  doc["contents"][0]["parts"][0]["text"] = text;
  JsonObject gen = doc["generationConfig"].to<JsonObject>();
  gen["responseModalities"][0] = "AUDIO";
  gen["speechConfig"]["voiceConfig"]["prebuiltVoiceConfig"]["voiceName"] = Display::isPixelCat() ? "Aoede" : ttsVoice.c_str();
  String json;
  serializeJson(doc, json);

  Base64PcmSink sink(Audio::ttsBuffer(), Audio::ttsCapacity());
  PsramRespSink respSink(8192);
  int code = -1;
  int primaryFailCode = 0;
  const char *usedModel = GEMINI_TTS_MODEL;
  const uint32_t t0 = millis();

  const size_t nModels = sizeof(TtsModels) / sizeof(TtsModels[0]);
  static ModelPreference ttsPreference;
  const size_t first = ttsPreference.first(millis());
  for (size_t attempt = 0; attempt < nModels; ++attempt) {
    const size_t m = ModelPreference::index(attempt, first);
    if (m > 0 && strcmp(TtsModels[m], TtsModels[0]) == 0) continue;
    sink.reset();
    respSink.reset();
    code = postGemini(TtsModels[m],
                      reinterpret_cast<const uint8_t *>(json.c_str()),
                      json.length(), respSink, 35000, &sink);
    if (code == 200 && sink.bytes() >= 2) {
      unwrapWavOrPcm(Audio::ttsBuffer(), sink.bytes(), pcm, frames, sampleRate);
      if (frames > 0) {
        usedModel = TtsModels[m];
        ttsPreference.remember(m, millis());
        break;
      }
    }
    if (code == 200 && sink.bytes() == 0) break;
    if (m == 0) primaryFailCode = code;
    Serial.printf("[tts] %s failed (%d), trying fallback...\n", TtsModels[m], code);
    if (code > 0 && code != 200 && !isRetryableStatus(code)) break;
  }

  if (code != 200 || frames == 0) {
    const int issueCode = (primaryFailCode == 429 || code == 429) ? 429 : code;
    Display::setApiIssue(issueCode == 429 ? Display::ApiIssue::Quota : Display::ApiIssue::TtsError);
    err = (code != 200) ? ("TTS " + describeError(code, respSink.c_str()))
                        : String("TTS returned 0 audio frames");
    return false;
  }

  Display::clearApiIssue(Display::ApiIssue::TtsError);
  if (sink.truncated()) Serial.println("[tts] answer too long, truncated.");

  Serial.printf("[tts:%s] %.1f s (%lu Hz) in %lu ms\n",
                usedModel, float(frames) / sampleRate,
                (unsigned long)sampleRate, (unsigned long)(millis() - t0));
  return true;
}

void clearHistory() { history.clear(); }
size_t historySize() { return history.size(); }
void setVoice(const String &v) { ttsVoice = v; }
String voice() { return ttsVoice; }
const String &lastError() { return err; }

}  // namespace Gemini
