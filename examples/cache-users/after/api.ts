// Browser sends GET /users/:id
export async function getUser(id: string) {
  const cached = cache.get(`user:${id}`);
  if (cached) {
    // on hit, skip users and return 200 JSON
    return { status: 200, json: cached };
  }
  const row = await db.query("SELECT id, name FROM users WHERE id = ?", [id]);
  // cache GET /users/:id responses for 30 seconds
  cache.set(`user:${id}`, row, 30);
  // return 200 JSON
  return { status: 200, json: row };
}
