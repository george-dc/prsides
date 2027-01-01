import { getUser } from "./api.js";

// GET /users/:id
export async function handleGetUser(id: string) {
  const result = await getUser(id);
  return { status: result.status, body: result.json };
}
