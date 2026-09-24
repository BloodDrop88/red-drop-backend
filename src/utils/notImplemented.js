// Shared stub handler for routes whose business logic is next-phase work
// (see CLAUDE.md Section 0). Keeps the route surface runnable end to end
// without implementing auth, matching, ML calls, etc. ahead of milestone.
function notImplemented(req, res) {
  res.status(501).json({
    data: null,
    error: {
      message: 'Not implemented yet — deferred until core feature development begins.',
    },
  });
}

module.exports = { notImplemented };
