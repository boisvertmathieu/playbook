#!/usr/bin/env node
import { main } from '../dist/server/cli.js'
main().catch((e) => {
  console.error(e.message)
  process.exitCode ||= 1
})
