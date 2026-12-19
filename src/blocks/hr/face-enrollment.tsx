import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, RefreshCw, ScanFace } from 'lucide-react';
import { toast } from 'sonner';

import { localeNames, supportedLocales, type AppLocale } from '@/config/locale';
import { apiGet, apiPost } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

import { faceCaptureStatus } from './face-capture-status';
import { stamp, t } from './workspace/helpers';

interface FaceReference {
  id: string;
  version: number;
  status: string;
  enrollmentMethod: string;
  enrolledAt: number;
  endedAt: number | null;
  endReason: string;
  previousMatch: string | null;
  reviewReason: string;
}
interface FacePersonData {
  capabilities: {
    recognitionReady: boolean;
    livenessAvailable: boolean;
    requireLiveness?: boolean;
  };
  consentNotice: { version: string };
  person: {
    id: string;
    status: string;
    linkedAccount: boolean;
    self: boolean;
  };
  current: (FaceReference & { reviewImageBase64: string | null }) | null;
  history: FaceReference[];
  attempts: {
    id: string;
    purpose: string;
    outcome: string;
    reviewStatus: string;
    createdAt: number;
  }[];
}

const END_REASONS = [
  'recaptured',
  'person_inactive',
  'consent_withdrawn',
  'rejected',
];
const endReasonLabel = (reason: string) =>
  END_REASONS.includes(reason) ? t('face.endReason.' + reason) : reason;
// Longest edge sent to the server; keeps the JPEG well under the API limit.
const MAX_EDGE = 960;

function CaptureDialog({
  companyId,
  personId,
  noticeVersion,
  replaces,
  onClose,
  onSaved,
}: {
  companyId: string;
  personId: string;
  noticeVersion: string;
  replaces: { id: string; version: number } | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const current = getLocale() as AppLocale;
  const [language, setLanguage] = useState<AppLocale>(current);
  const [acknowledged, setAcknowledged] = useState(false);
  const [alternative, setAlternative] = useState(false);
  const [photo, setPhoto] = useState('');
  const [cameraError, setCameraError] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const stop = () => {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    setStreaming(false);
  };
  useEffect(() => stop, []);
  const start = async () => {
    setCameraError(false);
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 } },
        audio: false,
      });
      if (video.current) {
        video.current.srcObject = stream.current;
        await video.current.play();
      }
      setStreaming(true);
    } catch {
      stop();
      setCameraError(true);
    }
  };
  const take = () => {
    const source = video.current;
    if (!source || !source.videoWidth) return;
    const scale = Math.min(
      1,
      MAX_EDGE / Math.max(source.videoWidth, source.videoHeight)
    );
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(source.videoWidth * scale);
    canvas.height = Math.round(source.videoHeight * scale);
    canvas
      .getContext('2d')
      ?.drawImage(source, 0, 0, canvas.width, canvas.height);
    setPhoto(canvas.toDataURL('image/jpeg', 0.85));
    stop();
  };
  const submit = useMutation({
    mutationFn: async () => {
      // A fresh 5-minute session is opened only when the photo is ready.
      const session = await apiPost<{
        sessionId: string;
        replaces: { id: string; version: number } | null;
      }>('/api/hr/face', {
        companyId,
        action: 'session',
        purpose: 'enroll',
        personId,
        recapture: !!replaces,
      });
      const target = session.replaces ?? replaces;
      return apiPost('/api/hr/face', {
        companyId,
        action: 'enroll',
        sessionId: session.sessionId,
        imageBase64: photo.slice(photo.indexOf(',') + 1),
        consent: true,
        adminConsent: {
          noticeVersion,
          noticeLanguage: language,
          workerAcknowledged: true,
          manualAlternativeExplained: true,
        },
        ...(target
          ? { replaceProfileId: target.id, replaceVersion: target.version }
          : {}),
      });
    },
    onSuccess: () => {
      toast.success(t('face.saved'));
      setPhoto('');
      onSaved();
    },
    onError: (e: Error) => {
      // Every submission needs a new live photo; identical bytes are a replay.
      setPhoto('');
      toast.error(e.message);
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submit.isPending) {
          stop();
          onClose();
        }
      }}
    >
      <DialogContent className="hr-dialog max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('face.capture.title')}</DialogTitle>
          <DialogDescription>{t('face.person.help')}</DialogDescription>
        </DialogHeader>
        <label className="flex flex-col gap-2 text-sm">
          {t('face.capture.language')}
          <select
            className="bg-card rounded-md border p-3"
            value={language}
            onChange={(e) => setLanguage(e.target.value as AppLocale)}
          >
            {supportedLocales.map((code) => (
              <option key={code} value={code}>
                {localeNames[code]}
              </option>
            ))}
          </select>
        </label>
        <p
          lang={language}
          className="bg-muted/40 rounded-lg border p-4 text-sm leading-6"
        >
          {m['hr.face.notice.body']({}, { locale: language })}
        </p>
        <label className="flex items-start gap-3 text-sm">
          <Checkbox
            checked={acknowledged}
            onCheckedChange={(value) => setAcknowledged(value === true)}
          />
          <span>{t('face.capture.acknowledged')}</span>
        </label>
        <label className="flex items-start gap-3 text-sm">
          <Checkbox
            checked={alternative}
            onCheckedChange={(value) => setAlternative(value === true)}
          />
          <span>{t('face.capture.alternative')}</span>
        </label>
        <p className="text-muted-foreground text-xs leading-5">
          {t('face.capture.guidance')}
        </p>
        {/* Plain wrapper: an overflow-hidden grid item can shrink to zero in a
            scrolling dialog, letting the footer buttons overlap the preview. */}
        <div>
          <div className="bg-muted relative aspect-[4/3] w-full overflow-hidden rounded-lg border">
            {/* The video stays mounted so a retake can reattach the stream. */}
            <video
              ref={video}
              playsInline
              muted
              className={
                'size-full -scale-x-100 object-cover' + (photo ? ' hidden' : '')
              }
            />
            {photo && (
              <img
                src={photo}
                alt={t('face.capture.preview')}
                className="absolute inset-0 size-full object-cover"
              />
            )}
            {!photo && !streaming && (
              <div className="absolute inset-0 flex items-center justify-center">
                <Camera className="text-muted-foreground size-10" />
              </div>
            )}
          </div>
        </div>
        {cameraError && (
          <p role="alert" className="text-destructive text-sm">
            {t('face.capture.cameraError')}
          </p>
        )}
        <DialogFooter className="flex-wrap gap-2">
          {photo ? (
            <Button
              variant="outline"
              disabled={submit.isPending}
              onClick={() => {
                setPhoto('');
                void start();
              }}
            >
              <RefreshCw />
              {t('face.capture.retake')}
            </Button>
          ) : streaming ? (
            <Button variant="outline" onClick={take}>
              <Camera />
              {t('face.capture.take')}
            </Button>
          ) : (
            <Button variant="outline" onClick={() => void start()}>
              <Camera />
              {t('face.capture.start')}
            </Button>
          )}
          <Button
            disabled={
              !photo || !acknowledged || !alternative || submit.isPending
            }
            onClick={() => submit.mutate()}
          >
            {t('face.capture.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** HR panel on the person page: capture, re-capture, void and history. */
export function FaceEnrollmentPanel({
  companyId,
  personId,
}: {
  companyId: string;
  personId: string;
}) {
  const qc = useQueryClient();
  const [capturing, setCapturing] = useState(false);
  const [reason, setReason] = useState('');
  const key = ['face-person', companyId, personId];
  const data = useQuery({
    queryKey: key,
    queryFn: () =>
      apiGet<FacePersonData>(
        '/api/hr/face?' +
          new URLSearchParams({ view: 'person', companyId, personId })
      ),
    enabled: !!companyId && !!personId,
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: key });
  const voidRef = useMutation({
    mutationFn: (row: FaceReference) =>
      apiPost('/api/hr/face', {
        companyId,
        action: 'review',
        id: row.id,
        version: row.version,
        decision: 'void',
        reason: reason.trim(),
      }),
    onSuccess: () => {
      setReason('');
      toast.success(t('face.saved'));
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const value = data.data;
  const current = value?.current;
  const captureStatus = value
    ? faceCaptureStatus(value.capabilities)
    : 'unavailable';
  const blocked =
    !value ||
    value.person.self ||
    value.person.status === 'inactive' ||
    !['ready', 'optional'].includes(captureStatus);
  return (
    <section className="bg-card space-y-4 rounded-xl border p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-semibold">
            <ScanFace className="size-5" />
            {t('face.person.title')}
          </h2>
          <p className="text-muted-foreground mt-1 max-w-2xl text-sm leading-6">
            {t('face.person.help')}
          </p>
        </div>
        <Button
          disabled={blocked || capturing}
          onClick={() => setCapturing(true)}
        >
          <Camera />
          {current ? t('face.person.recapture') : t('face.person.capture')}
        </Button>
      </div>
      {data.error && (
        <p role="alert" className="text-destructive text-sm">
          {data.error.message}
        </p>
      )}
      {value && !value.capabilities.recognitionReady && (
        <p className="text-sm">
          {t('face.service')}: {t('face.unavailable')}
        </p>
      )}
      {captureStatus === 'unknown' && (
        <p className="text-sm">{t('face.captureLivenessUnknown')}</p>
      )}
      {captureStatus === 'requiredUnavailable' && (
        <p className="text-sm">{t('face.captureLivenessRequired')}</p>
      )}
      {captureStatus === 'optional' && (
        <p className="text-sm">{t('face.captureLivenessOptional')}</p>
      )}
      {value?.person.self && <p className="text-sm">{t('face.person.self')}</p>}
      {value?.person.status === 'inactive' && (
        <p className="text-sm">{t('face.person.inactive')}</p>
      )}
      {value && !value.person.linkedAccount && (
        <p className="text-muted-foreground text-sm">
          {t('face.person.noAccount')}
        </p>
      )}
      {value &&
        (current ? (
          <div className="space-y-3 rounded-lg border p-4">
            <p className="text-sm font-medium">
              {t('face.status.' + current.status)} ·{' '}
              {t('face.method.' + current.enrollmentMethod)} ·{' '}
              {stamp(current.enrolledAt)}
            </p>
            {current.previousMatch && (
              <p
                role={current.previousMatch === 'matched' ? undefined : 'alert'}
                className={
                  'text-sm ' +
                  (current.previousMatch === 'not_matched'
                    ? 'text-destructive font-medium'
                    : current.previousMatch === 'matched'
                      ? 'text-muted-foreground'
                      : 'font-medium text-amber-800 dark:text-amber-300')
                }
              >
                {t('face.previousMatch.' + current.previousMatch)}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Input
                className="min-w-48 flex-1"
                aria-label={t('face.voidReason')}
                placeholder={t('face.voidReason')}
                value={reason}
                maxLength={500}
                onChange={(e) => setReason(e.target.value)}
              />
              <Button
                variant="outline"
                disabled={!reason.trim() || voidRef.isPending}
                onClick={() => voidRef.mutate(current)}
              >
                {t('face.void')}
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            {t('face.person.none')}
          </p>
        ))}
      {!!value?.history.length && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">{t('face.person.history')}</h3>
          <ul className="divide-y rounded-lg border text-sm">
            {value.history.map((row) => (
              <li key={row.id} className="flex flex-wrap gap-x-4 gap-y-1 p-3">
                <span className="font-medium">
                  {t('face.person.version')} {row.version}
                </span>
                <span>{t('face.status.' + row.status)}</span>
                <span className="text-muted-foreground">
                  {t('face.method.' + row.enrollmentMethod)} ·{' '}
                  {stamp(row.enrolledAt)}
                </span>
                {row.endedAt && (
                  <span className="text-muted-foreground">
                    {t('face.person.ended')} {stamp(row.endedAt)}
                    {row.endReason ? ' · ' + endReasonLabel(row.endReason) : ''}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!!value?.attempts.length && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">
            {t('face.person.recentAttempts')}
          </h3>
          <ul className="divide-y rounded-lg border text-sm">
            {value.attempts.map((row) => (
              <li key={row.id} className="flex flex-wrap gap-x-4 gap-y-1 p-3">
                <span>{t('face.purpose.' + row.purpose)}</span>
                <span>{t('face.outcome.' + row.outcome)}</span>
                {row.reviewStatus !== 'none' && (
                  <span className="text-muted-foreground">
                    {t('face.attemptStatus.' + row.reviewStatus)}
                  </span>
                )}
                <span className="text-muted-foreground">
                  {stamp(row.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {capturing && value && (
        <CaptureDialog
          companyId={companyId}
          personId={personId}
          noticeVersion={value.consentNotice.version}
          replaces={
            current ? { id: current.id, version: current.version } : null
          }
          onClose={() => setCapturing(false)}
          onSaved={() => {
            setCapturing(false);
            refresh();
          }}
        />
      )}
    </section>
  );
}
