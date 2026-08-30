import { db } from './db';

const users = await db.orm.public.User
  .select('id', 'username', 'email')
  .all();

console.log(users);