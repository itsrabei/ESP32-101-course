#include "YouSearch.h"
#include "SearchBodyReader.h"
#include <HTTPClient.h>
#include <NetworkClientSecure.h>
#include "PsramJson.h"
#include "secrets.h"
#include "Display.h"

namespace {

bool youKeyMissing(const char *k) {
  return !k || !*k || strncmp(k, "YOUR_", 5) == 0;
}

String urlEncode(const String &s) {
  static const char hex[] = "0123456789ABCDEF";
  String out;
  out.reserve(s.length() * 3);
  for (size_t i = 0; i < s.length(); ++i) {
    const uint8_t c = s[i];
    if (isalnum(c) || c == '-' || c == '_' || c == '.' || c == '~') {
      out += char(c);
    } else {
      out += '%';
      out += hex[c >> 4];
      out += hex[c & 15];
    }
  }
  return out;
}

String hostOf(const char *url) {
  String u = url ? url : "";
  int start = u.indexOf("://");
  start = start < 0 ? 0 : start + 3;
  int end = u.indexOf('/', start);
  String h = u.substring(start, end < 0 ? u.length() : end);
  if (h.startsWith("www.")) h = h.substring(4);
  return h;
}

void appendResults(String &out, JsonArrayConst arr, const char *label, int &index) {
  for (JsonObjectConst r : arr) {
    if (out.length() > 3800) return;
    out += String(index++) + ". [" + label + "] " + (r["title"] | "");
    const char *age = r["page_age"] | (const char *)nullptr;
    if (age) out += String(" (") + age + ")";
    out += " - " + hostOf(r["url"] | "") + "\n";
    const char *desc = r["description"] | "";
    int n = 0;
    JsonArrayConst snips = r["snippets"].as<JsonArrayConst>();
    for (const char *snip : snips) {
      if (!snip || !*snip) continue;
      if (n++ >= 2) break;
      String s = snip;
      if (s.length() > 400) s = s.substring(0, 400) + "...";
      out += "   " + s + "\n";
    }
    if (n == 0 && *desc) out += String("   ") + desc + "\n";
  }
}

}  // namespace

namespace YouSearch {

String search(const String &query, int count) {
  if (query.isEmpty()) return "Search skipped: empty query.";
  if (youKeyMissing(YOU_API_KEY)) {
    Display::setApiIssue(Display::ApiIssue::SearchError);
    return "Search unavailable: YOU_API_KEY not configured.";
  }

  NetworkClientSecure client;
  client.setInsecure();
  HTTPClient http;
  http.useHTTP10(true);  // Raw JSON stream without HTTP/1.1 chunk framing.
  http.setConnectTimeout(10000);
  constexpr uint16_t timeoutMs = 18000;
  http.setTimeout(timeoutMs);

  const String url = "https://ydc-index.io/v1/search?count=" + String(count) +
                     "&query=" + urlEncode(query);
  if (!http.begin(client, url)) {
    Display::setApiIssue(Display::ApiIssue::SearchError);
    return "Search failed: cannot connect.";
  }
  http.addHeader("X-API-Key", YOU_API_KEY);
  http.addHeader("Accept", "application/json");

  const int code = http.GET();
  if (code != 200) {
    const String errBody = (code > 0) ? String(code) : HTTPClient::errorToString(code);
    http.end();
    Serial.printf("[search] HTTP %d: %s\n", code, errBody.substring(0, 200).c_str());
    Display::setApiIssue(Display::ApiIssue::SearchError);
    return (code > 0) ? ("Search failed (HTTP " + String(code) + ").")
                      : ("Search connection error: " + errBody);
  }

  JsonDocument filter(PsramJsonAllocator::instance());
  for (const char *section : {"web", "news"}) {
    JsonObject f = filter["results"][section][0].to<JsonObject>();
    f["title"] = true;
    f["url"] = true;
    f["description"] = true;
    f["snippets"] = true;
    f["page_age"] = true;
  }

  JsonDocument doc(PsramJsonAllocator::instance());
  SearchBodyReader body(http.getStream(), timeoutMs);
  DeserializationError err =
    deserializeJson(doc, body, DeserializationOption::Filter(filter));
  http.end();
  if (err) {
    Display::setApiIssue(Display::ApiIssue::SearchError);
    return String("Search failed: bad response (") + err.c_str() + ").";
  }

  Display::clearApiIssue(Display::ApiIssue::SearchError);

  String out;
  out.reserve(4096);
  int index = 1;
  appendResults(out, doc["results"]["news"], "news", index);
  appendResults(out, doc["results"]["web"], "web", index);
  if (out.isEmpty()) out = "No results found.";
  return out;
}

}  // namespace YouSearch
