import { mock } from 'node:test';

// These integration fixtures model 2030 business events. Freeze the test
// process after those events; application code still uses its normal clock.
mock.timers.enable({ apis: ['Date'], now: new Date('2031-01-15T04:00:00Z') });
