/** Printed to stderr when the command line is wrong. */
export const USAGE = [
  "usage: harvest [sync] [--vault <dir>] [--state <dir>] [--org <org>] [--since <ISO-8601> | --days <n>] [--pr <owner/repo#n|URL>]",
  "       harvest context --pr <owner/repo#n|URL|n> [--vault <dir>] [--state <dir>] [--org <org>]",
  "       harvest queue [--vault <dir>] [--state <dir>] [--org <org>]",
  "       harvest lens prepare --changed <file> [--vault <dir>] [--state <dir>] [--org <org>]",
  "       harvest lens apply --batch <file> [--vault <dir>] [--state <dir>] [--org <org>]",
  "       harvest post --pr <owner/repo#n|URL> --event COMMENT|APPROVE|REQUEST_CHANGES [--vault <dir>] [--state <dir>] [--org <org>]",
].join("\n")
