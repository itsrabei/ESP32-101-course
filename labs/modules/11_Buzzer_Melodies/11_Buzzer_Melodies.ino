// Connect a passive piezo between GPIO 18 and GND.
constexpr int buzzerPin = 18;
constexpr int rest = 0, C = 523, D = 587, E = 659, F = 698, G = 784, A = 880;

struct Note {
  int frequency;
  int beats;
};

const Note marioIntro[] = {
  {E,1}, {E,1}, {rest,1}, {E,1}, {rest,1}, {C,1}, {E,2},
  {G,2}, {rest,2}, {392,2}
};

const Note odeToJoy[] = {
  {E,1}, {E,1}, {F,1}, {G,1}, {G,1}, {F,1}, {E,1}, {D,1},
  {C,1}, {C,1}, {D,1}, {E,1}, {E,1}, {D,1}, {D,2}
};

const Note twinkle[] = {
  {C,1}, {C,1}, {G,1}, {G,1}, {A,1}, {A,1}, {G,2},
  {F,1}, {F,1}, {E,1}, {E,1}, {D,1}, {D,1}, {C,2}
};

void play(const Note* notes, size_t count, int beatMs) {
  for (size_t i = 0; i < count; ++i) {
    int duration = notes[i].beats * beatMs;
    if (notes[i].frequency != rest) {
      tone(buzzerPin, notes[i].frequency);
      delay(duration * 4 / 5);
      noTone(buzzerPin);
      delay(duration - duration * 4 / 5);
    } else {
      delay(duration);
    }
  }
  delay(1000);
}

void setup() {
  pinMode(buzzerPin, OUTPUT);
}

void loop() {
  play(marioIntro, sizeof(marioIntro) / sizeof(Note), 130);
  play(odeToJoy, sizeof(odeToJoy) / sizeof(Note), 260);
  play(twinkle, sizeof(twinkle) / sizeof(Note), 260);
}
