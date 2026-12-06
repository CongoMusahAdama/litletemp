// Admin tool: list accounts or reset someone's password.
//   node scripts/reset-password.js                 -> list every account
//   node scripts/reset-password.js "Name" newpass  -> set a new password for Name
// Reads MONGO_URI from backend/.env. The person can change it later in the app.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const User = require('../models/User');

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function main() {
  const [name, password] = process.argv.slice(2);
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });

  if (!name) {
    const users = await User.find({}).sort({ name: 1 });
    for (const u of users) {
      console.log(`${u.name.padEnd(16)} paired: ${u.coupleId ? 'yes' : 'no '}  password: ${u.passwordHash ? 'set' : 'NONE'}`);
    }
    return;
  }
  if (!password || password.length < 4) throw new Error('Give a new password of at least 4 characters');

  const key = name.trim().toLowerCase();
  const user = await User.findOne({
    $or: [{ username: key }, { name: new RegExp(`^${escapeRegex(name.trim())}$`, 'i') }],
  });
  if (!user) throw new Error(`No account named "${name}"`);

  user.passwordHash = await bcrypt.hash(password, 10);
  user.tokenVersion = (user.tokenVersion || 0) + 1; // signs out old sessions
  user.mustChangePassword = true; // the app asks them to choose their own
  await user.save();
  console.log(`Password reset for ${user.name}. They can now sign in with name "${user.name}" and the new password.`);
}

main()
  .catch((error) => { console.error(error.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
