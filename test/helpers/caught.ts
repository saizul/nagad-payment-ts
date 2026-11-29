/** Resolves with the rejection reason of `promise`, typed loosely for assertions. Fails if it resolves. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function caught(promise: Promise<unknown>): Promise<any> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the promise to reject');
}
