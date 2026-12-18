/** ffprobe ran and refused the file, as opposed to ffprobe itself failing. */
export class UnreadableMediaException extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnreadableMediaException';
  }
}
