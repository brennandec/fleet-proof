// The recorded fixture's failing code — run by the fixture's own spec command.
function greet(user) {
  return 'Hello, ' + user.name + '!';
}

try {
  greet(undefined);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
console.log('unexpected: no failure');
process.exit(0);
