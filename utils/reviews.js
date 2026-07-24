const db = require('../db/database');

const insertReview = db.prepare(
  'INSERT INTO reviews (payment_id, reviewer_id, seller_id, rating, comment) VALUES (?, ?, ?, ?, ?)'
);
const getReviewByPaymentStmt = db.prepare('SELECT * FROM reviews WHERE payment_id = ?');
const listBySellerStmt = db.prepare(`
  SELECT reviews.*, users.display_name AS reviewer_name
  FROM reviews JOIN users ON users.id = reviews.reviewer_id
  WHERE reviews.seller_id = ?
  ORDER BY reviews.id DESC
`);
const sellerStatsStmt = db.prepare(
  'SELECT COUNT(*) AS count, AVG(rating) AS average FROM reviews WHERE seller_id = ?'
);

function createReview(paymentId, reviewerId, sellerId, rating, comment) {
  insertReview.run(paymentId, reviewerId, sellerId, rating, comment);
}

function getReviewForPayment(paymentId) {
  return getReviewByPaymentStmt.get(paymentId);
}

function listSellerReviews(sellerId) {
  return listBySellerStmt.all(sellerId);
}

// { count, average } — average is null (not 0) when there are no reviews yet,
// so templates can tell "0.0 rating" apart from "no reviews".
function getSellerRatingStats(sellerId) {
  const row = sellerStatsStmt.get(sellerId);
  return { count: row.count, average: row.average === null ? null : Number(row.average) };
}

module.exports = { createReview, getReviewForPayment, listSellerReviews, getSellerRatingStats };
