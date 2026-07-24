function dmRoomName(idA, idB) {
  const [a, b] = [Number(idA), Number(idB)].sort((x, y) => x - y);
  return `dm:${a}-${b}`;
}

// Returns [idA, idB] for a well-formed "dm:<a>-<b>" room name, or null otherwise.
function parseDmRoom(room) {
  const match = /^dm:(\d+)-(\d+)$/.exec(room);
  if (!match) return null;
  return [Number(match[1]), Number(match[2])];
}

function isUserAllowedInRoom(userId, room) {
  if (room === 'global') return true;
  const pair = parseDmRoom(room);
  if (!pair) return false;
  return pair.includes(Number(userId));
}

// A private per-user Socket.IO room every authenticated socket joins on
// connect, independent of any chat room — used to push things like "your
// item sold" notifications straight to that user's open tabs.
function notificationRoom(userId) {
  return `user:${userId}`;
}

module.exports = { dmRoomName, parseDmRoom, isUserAllowedInRoom, notificationRoom };
