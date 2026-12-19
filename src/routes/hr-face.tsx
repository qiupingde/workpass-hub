import { createFileRoute } from '@tanstack/react-router';

import { FaceWorkspace } from '@/blocks/hr/face-workspace';

export const Route = createFileRoute('/hr-face')({ component: FaceWorkspace });
