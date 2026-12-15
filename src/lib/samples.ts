import type { SavedModel } from '../types'
import { SAMPLE_MODEL } from './sample'
import { CLINICAL_MODEL } from './sampleClinical'

export type SampleInfo = { id: string; label: string; description: string; model: SavedModel; organize: boolean }

/** Models offered under Sample in the toolbar. `organize`: lay it out automatically after loading. */
export const SAMPLES: SampleInfo[] = [
  {
    id: 'order',
    label: 'Order domain',
    description: '5 classes, 2 enumerations: a quick tour',
    model: SAMPLE_MODEL,
    organize: false,
  },
  {
    id: 'clinical',
    label: 'Clinical care',
    description: '32 classes, 8 enumerations, 8 individuals: every feature',
    model: CLINICAL_MODEL,
    organize: true,
  },
]
