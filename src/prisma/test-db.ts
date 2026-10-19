
import { db } from './db';


// ***** CREATE *****
// const users = await db.orm.public.User.create({
//   username: "leela",
//   email: "leela@test.com",
//   password: "test123",
//   verifiedStatus: true
// })

  // const users = await db.orm.public.User.createAll([ // create many at once
  //   {username: "raghu",email:"raghu@test.com",password:"test123",verifiedStatus:false},
  //   {username: "shree",email:"shree@test.com",password:"test123",verifiedStatus:true},
  //   {username: "sneha",email:"sneha@test.com",password:"test123",verifiedStatus:true},
  //   {username: "hamza",email:"hamza@test.com",password:"test123",verifiedStatus:false}
  // ]);

// ***** READ ***** 
// const users = await db.orm.public.User
//   .select('id', 'username', 'email','verifiedStatus')
//   .all();

// const users = await db.orm.public.User.where({verifiedStatus: true}).all(); // for all
// const users  = await db.orm.public.User.where({email:"leela@test.com"}).first() // one or null


// ***** UPDATE *****
// const users = await db.orm.public.User
//       .where({username:"leela"})
//       .update({verifiedStatus: false})  

// ***** DELETE *****
// const users  = await db.orm.public.User
//   .where({username:"akshay"})
//   .delete()

// ------------------------------------------------------------------------------------------------------------------------------------------------

// *****  Data Access Logics *****

import  {createUser,getUserById,getUserByEmail, updateUser, deleteUser}  from '../data/user';
// const user = await createUser(
//   'messi',
//   'messi@test.com',
//   'test123'
// )

// const user = await getUserById(2);

// const user = await getUserByEmail("leela@test.com")

// const user = await updateUser(2,"Ravi")

// const user = await deleteUser(9);


// ***** sort and paginate *****

// const users = await db.orm.public.User
//                 .select("id","username","email","verifiedStatus")
//                 .orderBy((p)=>p.id.desc())
//                 .limit(3)
//                 .offset(3)
//                 .all();

// relations and Joins

// const user = await db.orm.public.User
//               .include("posts")
//               .all();

// console.dir(user,{depth:null});

// const post = await db.orm.public.Post
//               .include("user")
//               .all();

// console.log(post);

// const user = await db.orm.public.User
//               .select("username","email","id","verifiedStatus")
//               .where((u)=>u.posts.some((p)=>p.status.eq("published")))
//               .include("posts",(p)=>
//                 p.select("id","audioId","status")
//                  .where({status:"published"})
//               )
//               .all();

// console.dir(user,{depth:null});



// const user = await db.orm.public.Post
//                 .where({id:2})
//                 .update({status:"published"})
// console.log(user);

// Audio creation

const audio = await db.orm.public.Audio
  .create({
    audioRef: "test-audio-10",
    cloudinaryPublicId: "test-audio-10",
    length: 140,
    userId: 16
  });

console.log(audio);

// const audio = await db.orm.public.Audio.all();

// Post Creation

// const post = await db.orm.public.Post.create({
//     userId: 5,
//     audioId: 3,
//     status: "published",
//     visibility: "public"
// });

// const post = await db.orm.public.Post.all();

// console.log(post);
