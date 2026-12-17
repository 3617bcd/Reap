#!/bin/bash
cd /home/claude/harness && /home/claude/tools/node_modules/.bin/esbuild entry.ts --bundle --format=iife --outfile=bundle.js --alias:@=/home/claude/w/rea-premiere/src --log-level=warning && echo '<html><body><script src="bundle.js"></script></body></html>' > index.html
