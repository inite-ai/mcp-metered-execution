/** The file an execution's thread starts from (./spawn.ts). */
import { loadQuickJS } from './quickjs.ts'
import { serve } from './thread.ts'

serve(loadQuickJS)
