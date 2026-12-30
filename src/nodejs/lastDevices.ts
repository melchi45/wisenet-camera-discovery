'use strict';

import type { DeviceSummary } from './deviceSummary';

// The devices that the MCP server saw last, in a file of the user, so that the
// next run can tell what changed while none was running (ROADMAP F39). As
// list_devices gives them: without passwords.

const fs = require('fs');
const path = require('path');
const { dataFolder, writePrivate } = require('./localServerFile');

/** An older list is not compared: too much would have changed. */
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export type LastDevice = { key: string; device: DeviceSummary; extended: boolean };
export type LastDevices = { savedAt: string; devices: LastDevice[] };
export type LastDevicesStore = { read(): LastDevices | null; write(last: LastDevices): void };

function lastDevicesFile(file: string = path.join(dataFolder(), 'last-devices.json')): LastDevicesStore {
  return {
    /** null: there is none, or it cannot be used. */
    read() {
      try {
        const { savedAt, devices } = JSON.parse(fs.readFileSync(file, 'utf8'));
        const age = Date.now() - Date.parse(savedAt);
        const usable = age <= MAX_AGE_MS && Array.isArray(devices) && devices.length > 0
          && devices.every((one) => typeof one?.key === 'string' && typeof one.device?.ip === 'string' && typeof one.extended === 'boolean');
        return usable ? { savedAt, devices } : null;
      } catch {
        return null;
      }
    },
    /** Throws when it cannot be written. */
    write(last) {
      writePrivate(file, JSON.stringify(last));
    },
  };
}

module.exports = { lastDevicesFile };
