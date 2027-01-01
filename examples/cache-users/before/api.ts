// Browser sends GET /users/:id
export async function getUser(id: string) {
  const row = await db.query("SELECT id, name FROM users WHERE id = ?", [id]);
  // return 200 JSON
  return { status: 200, json: row };
}
