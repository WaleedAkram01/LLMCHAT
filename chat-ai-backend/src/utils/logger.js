import util from "node:util";
import pino from "pino";

// LOG_LEVEL: debug | info | warn | error. Defaults to "info", so the verbose
// debug output (prompts, model responses, file contents) is off unless
// explicitly enabled.
export const baseLogger = pino({ level: process.env.LOG_LEVEL || "info" });

// console-style API (any number of arguments) on top of pino. Arguments are
// only formatted when the level is enabled, so disabled debug calls with
// large objects cost almost nothing.
const at = (level) => (...args) => {
  if (baseLogger.isLevelEnabled(level)) {
    baseLogger[level](util.format(...args));
  }
};

const logger = {
  debug: at("debug"),
  info: at("info"),
  warn: at("warn"),
  error: at("error"),
};

export default logger;
