// The error every platform and module route throws for a documented failure. The handler in
// app.ts answers it as {error: {code, message}} with its status; the contract export scans these
// constructor calls to build contracts/errors-v1.json.
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
