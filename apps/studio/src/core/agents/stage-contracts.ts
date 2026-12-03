import type { ExternalStage } from '@explainer-studio/shared';
import { directContract } from './director/contract.ts';
import { researchContract } from './researcher/contract.ts';
import { scriptContract } from './scriptwriter/contract.ts';
import type { AnyStageContract } from './stage-contract.ts';

/** Each external stage's contract (P1C.14), for code that handles a stage by its id. */
export const STAGE_CONTRACTS: Readonly<Record<ExternalStage, AnyStageContract>> = {
  research: researchContract,
  direct: directContract,
  script: scriptContract,
};
