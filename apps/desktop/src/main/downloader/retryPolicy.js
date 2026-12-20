// Required fragments must fail the transfer rather than producing a partial file.
const YT_DLP_RETRY_ARGS = Object.freeze([
  "--abort-on-unavailable-fragments",
  "--retries", "5",
  "--fragment-retries", "5",
  "--retry-sleep", "http:exp=1:15",
  "--retry-sleep", "fragment:exp=1:15",
  "--socket-timeout", "30",
]);

module.exports = { YT_DLP_RETRY_ARGS };
