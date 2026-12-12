/** Original music-box arrangement for test renders. No third-party recordings. */
export function musicBox(seconds: number): Buffer {
  const rate = 22050;
  const samples = Math.ceil(seconds * rate);
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 2, 40);
  const chords = [
    [50, 57, 66, 69],
    [47, 54, 62, 69],
    [43, 50, 59, 66],
    [45, 52, 61, 64],
    [42, 49, 57, 64],
    [43, 50, 59, 62],
    [45, 52, 59, 61],
    [50, 57, 62, 66],
  ];
  const notes = [0, 2, 1, 3, 2, 1];
  const beat = 0.42;
  const phrase = Buffer.alloc(
    Math.ceil((notes.length * chords.length * beat + 3) * rate) * 2,
  );
  for (const [bar, chord] of chords.entries()) {
    for (const [step, n] of notes.entries()) {
      const offset = Math.round((bar * notes.length + step) * beat * rate);
      const frequency = 440 * 2 ** ((chord[n] - 69) / 12);
      for (let i = 0; i < 3 * rate; i++) {
        const t = i / rate;
        const phase = 2 * Math.PI * frequency * t;
        const env =
          Math.min(1, t * 45) * Math.exp(-2.2 * t) * Math.min(1, (3 - t) * 10);
        const pos = (i + offset) * 2;
        phrase.writeInt16LE(
          phrase.readInt16LE(pos) +
            Math.round(
              7800 * env * (Math.sin(phase) + 0.23 * Math.sin(2.01 * phase)),
            ),
          pos,
        );
      }
    }
  }
  const cycle = Math.round(notes.length * chords.length * beat * rate);
  for (let i = 0; i < samples; i++) {
    const pos = i % cycle;
    const tail =
      i >= cycle && pos < 3 * rate ? phrase.readInt16LE((pos + cycle) * 2) : 0;
    wav.writeInt16LE(
      Math.round(
        (phrase.readInt16LE(pos * 2) + tail) *
          Math.min(1, (samples - i) / (rate * 3)),
      ),
      44 + 2 * i,
    );
  }
  return wav;
}
