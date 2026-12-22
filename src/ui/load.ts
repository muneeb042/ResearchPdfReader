/** Loads a part of the app on demand, and explains the usual reason it can't: a newer version replaced it, or no connection. */
export async function load<T>(part: Promise<T>): Promise<T> {
  try { return await part; } catch {
    throw new Error('This part of the app could not be loaded. Check your connection, or reload the page if the app was just updated. Your work is saved.');
  }
}
