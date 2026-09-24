function ok(res, data, status = 200) {
  return res.status(status).json({ data, error: null });
}

function fail(res, status, message, fields) {
  return res.status(status).json({ data: null, error: { message, fields } });
}

module.exports = { ok, fail };
