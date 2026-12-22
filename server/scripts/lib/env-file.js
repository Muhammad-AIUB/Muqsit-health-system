// Reads an env file of server/ WITHOUT putting it into process.env.
const fs = require('fs');
const path = require('path');

module.exports = function readEnvFile(name) {
  const file = path.join(__dirname, '..', '..', name);
  return fs.existsSync(file) ? require('dotenv').parse(fs.readFileSync(file)) : {};
};
