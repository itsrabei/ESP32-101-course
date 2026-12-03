#pragma once
#include <Arduino.h>

namespace YouSearch {

// Runs a You.com web search and returns a compact text digest suitable for
// feeding to the LLM. On failure returns a short error description.
String search(const String &query, int count);

}  // namespace YouSearch
