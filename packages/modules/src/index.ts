// Main entry point that exports all modules
// This file is used for the "all.min.js" bundle
// Module rules: all.min.js keeps inject, cookies, and maintenance only.
// Load webflow.min.js, params.min.js and format.min.js as their own scripts.

// Import bundled modules
import './inject/index';
import './cookies/index';
import './maintenance/index';

// All modules are self-registering via IIFE pattern
// They attach themselves to window.stagepass
