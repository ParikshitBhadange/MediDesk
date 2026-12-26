const tails = new Map();

function withLock(key, task) {
  const run = (tails.get(key) || Promise.resolve()).then(task);
  const tail = run.catch(() => {});
  tails.set(key, tail);
  tail.then(() => tails.get(key) === tail && tails.delete(key));
  return run;
}

module.exports = { withLock };