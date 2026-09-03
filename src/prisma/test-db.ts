import { db } from './db';


// ***** CREATE *****
// const users = await db.orm.public.User.create({
//   username: "leela",
//   email: "leela@test.com",
//   password: "test123",
//   verifiedStatus: true
// })

// ***** READ ***** 
// const users = await db.orm.public.User
//   .select('id', 'username', 'email','verifiedStatus')
//   .all();

// ***** UPDATE *****
// const users = await db.orm.public.User
//       .where({username:"rahul"})
//       .update({verifiedStatus: true})  

// ***** DELETE *****
// const users  = await db.orm.public.User
//   .where({username:"akshay"})
//   .delete()

console.log(users);