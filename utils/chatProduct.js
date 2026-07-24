const db = require('../db/database');

const getProductForChat = db.prepare(
  'SELECT id, name, seller_id, status FROM products WHERE id = ? AND deleted_at IS NULL'
);

// A product is only accepted as "what this chat is about" if it exists and one
// of the two chat participants is actually its seller. Otherwise a forged query
// string or socket payload could tag an unrelated product onto someone else's
// conversation.
function resolveChatProduct(productId, participantA, participantB) {
  const id = Number(productId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const product = getProductForChat.get(id);
  if (!product) return null;
  if (product.seller_id !== Number(participantA) && product.seller_id !== Number(participantB)) return null;
  return product;
}

module.exports = { resolveChatProduct };
