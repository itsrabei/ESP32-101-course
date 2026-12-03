#pragma once
#include <Arduino.h>

namespace Gemini {

// Sends either a voice message (wav != nullptr) or a text message to the
// assistant. Handles You.com web-search tool calls and model fallback internally.
// `heard` receives the transcription of a voice message.
bool ask(const uint8_t *wav, size_t wavBytes, const String &text,
         String &heard, String &reply);

// Converts text to speech. On success pcm/frames/sampleRate describe 16-bit
// mono PCM stored in Audio::ttsBuffer() (WAV headers stripped automatically).
bool speak(const String &text, const int16_t *&pcm, size_t &frames, uint32_t &sampleRate);

void clearHistory();
size_t historySize();
void setVoice(const String &voice);
String voice();
const String &lastError();

}  // namespace Gemini
