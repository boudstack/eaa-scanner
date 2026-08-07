'use strict';

/**
 * Single source of truth for how the tool identifies itself — the CLI banner,
 * the web UI footer and the credit line on every generated report all read
 * from here, so authorship is stated once rather than copy-pasted into four
 * files that then drift apart.
 */
module.exports = {
  TOOL_NAME: 'EAA Scanner',
  TOOL_AUTHOR: 'Oussama Boudmarh',
  TOOL_URL: 'https://github.com/boudstack/eaa-scanner',
  AUTHOR_URL: 'https://boudmarh.com',
};
