import type { AttendanceAction } from '@/config/hr/attendance';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import {
  calculationDetail,
  createDrafts,
  placeholder,
  previewCalculation,
  saveCalculation,
} from './calculations';
import {
  cancelCorrection,
  correctionDetail,
  corrections,
  reviewCorrection,
  submitCorrection,
} from './corrections';
import { recordEvent, syncEvents } from './events';
import { readFacePolicy, saveFacePolicy } from './face-policy';
import { attendanceFenceCommand, attendanceFences } from './fences';
import {
  anomalies,
  configuration,
  days,
  eventDetail,
  events,
  people,
  sessionDetail,
  sessions,
  sites,
} from './reads';
import {
  attendanceSiteAccess,
  discoverAttendanceSites,
  saveAttendanceSiteAccess,
} from './site-access';
import {
  attendanceSiteAccessPeople,
  attendanceSiteAccessSites,
} from './site-access-options';

export async function getAttendance(
  ctx: HrContext,
  query: Record<string, unknown>,
  sessionId?: string
) {
  switch (query.view) {
    case 'face-policy':
      return readFacePolicy(ctx, sessionId);
    case 'site-access-people':
      return attendanceSiteAccessPeople(ctx, query);
    case 'site-access-sites':
      return attendanceSiteAccessSites(ctx, query);
    case 'site-access':
      return attendanceSiteAccess(
        ctx,
        String(query.personId ?? ctx.personId ?? ''),
        sessionId
      );
    case 'configuration':
      return configuration(ctx);
    case 'people':
      return people(ctx, query);
    case 'sites':
      return sites(ctx, query);
    case 'fences':
      return attendanceFences(ctx, query);
    case 'events':
      return events(ctx, query);
    case 'event':
      return eventDetail(ctx, String(query.id ?? ''));
    case 'sessions':
      return sessions(ctx, query);
    case 'session':
      return sessionDetail(ctx, String(query.id ?? ''));
    case 'days':
      return days(ctx, query);
    case 'anomalies':
      return anomalies(ctx, query);
    case 'corrections':
      return corrections(ctx, query);
    case 'correction':
      return correctionDetail(ctx, String(query.id ?? ''));
    case 'calculation':
      return calculationDetail(ctx, String(query.id ?? ''));
    default:
      throw new HrError('Unknown attendance view.');
  }
}
export async function attendanceCommand(
  ctx: HrContext,
  action: AttendanceAction,
  data: unknown,
  sessionId?: string
) {
  switch (action) {
    case 'face-policy.save':
      return saveFacePolicy(ctx, data, sessionId);
    case 'site-access.save':
      return saveAttendanceSiteAccess(ctx, data, sessionId);
    case 'sites.discover':
      return discoverAttendanceSites(ctx, data);
    case 'event.record':
      return recordEvent(ctx, data);
    case 'event.sync':
      return syncEvents(ctx, data);
    case 'fence.save':
    case 'fence.publish':
      return attendanceFenceCommand(ctx, action, data);
    case 'correction.submit':
      return submitCorrection(ctx, data);
    case 'correction.review':
      return reviewCorrection(ctx, data);
    case 'correction.cancel':
      return cancelCorrection(ctx, data);
    case 'calculation.preview':
      return previewCalculation(ctx, data);
    case 'calculation.save':
      return saveCalculation(ctx, data);
    case 'drafts.create':
      return createDrafts(ctx, data);
    case 'placeholder.create':
    case 'placeholder.cancel':
      return placeholder(ctx, action, data);
    default:
      throw new HrError('Unknown attendance action.');
  }
}
