/**
 * Hands the pinned reaper image to Testcontainers before any suite starts a container.
 *
 * Loaded through `setupFiles`, so it runs in each suite's own environment, where Testcontainers
 * reads `RYUK_CONTAINER_IMAGE` when it first starts the reaper. Assigned unconditionally: an
 * image named by the environment would bypass the pin.
 */
import { REAPER_IMAGE } from './images'

process.env.RYUK_CONTAINER_IMAGE = REAPER_IMAGE
