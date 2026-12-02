/** The interpreter this reference runs programs in. A host with another build of QuickJS passes its own loader. */
import { getQuickJS } from 'quickjs-emscripten'

export const loadQuickJS = getQuickJS
