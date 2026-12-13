/**
 * The container images the end-to-end suites run against, pinned by digest.
 *
 * This is the only file in the repository that names an image. A digest is the multi-architecture
 * index digest, so every platform pulls the same release; a tag alone moves under the suite. A
 * digest is resolved from the registry, never written from memory:
 *
 *     docker pull <image>:<tag> && docker inspect --format '{{index .RepoDigests 0}}' <image>:<tag>
 *
 * or, without pulling, `docker buildx imagetools inspect <image>:<tag>`, which prints the index
 * `Digest:`. The minor in the tag is read from `postgres --version` inside the pulled image.
 */

/** The PostgreSQL majors the suites cover: the oldest and the newest supported one. */
export type PostgresMajor = 15 | 19

/** The PostgreSQL server images, keyed by major. */
export const POSTGRES_IMAGES: Readonly<Record<PostgresMajor, string>> = Object.freeze({
  15: 'postgres:15.20@sha256:868b5ee219026c0f34c99d696d4494ccb3705cf1a18bed1e0b9de64d9c011ccd',
  19: 'postgres:19.0@sha256:4ea94de574c17f0372722806c949757050fbb1cd7648410fe45d6bba275cc00e'
})

/**
 * The reaper image Testcontainers starts beside the suites to remove their containers when the
 * process exits. Testcontainers names it by tag alone, so it is pinned here and handed to the
 * library through `RYUK_CONTAINER_IMAGE` by `pin-reaper-image.ts`, which every suite loads first.
 */
export const REAPER_IMAGE =
  'testcontainers/ryuk:0.14.0@sha256:7c1a8a9a47c780ed0f983770a662f80deb115d95cce3e2daa3d12115b8cd28f0'

/** The majors, in ascending order, for a suite that runs once per version. */
export const POSTGRES_MAJORS: readonly PostgresMajor[] = Object.freeze([15, 19])
