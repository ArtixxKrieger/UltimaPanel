/** Error whose message is safe to show to the signed-in panel user. */
export class UserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserError";
  }
}
