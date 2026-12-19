'use strict';

const { getSession } = require('../../lib/auth');
const { loadConsultations, toCsv, sendJson } = require('../../lib/store');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Method not allowed' });
  }
  try {
    const session = await getSession(req);
    if (!session) return sendJson(res, 401, { error: 'Authentication required.' });

    const list = await loadConsultations();
    const csv = toCsv(list);
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="cj-chambers-consultations.csv"',
      'Cache-Control': 'no-store'
    });
    res.end(csv);
  } catch (err) {
    return sendJson(res, 500, { error: err.message || 'Server error' });
  }
};
