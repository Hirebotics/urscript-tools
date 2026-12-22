#!/bin/bash

set -e

# Resolve this script's directory, so it can run from any folder.
DOCKER_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" > /dev/null 2>&1 && pwd)"

# The Dockerfile holds the default version, so there is one place to change it.
DEFAULT_VERSION="$(sed -n 's/^ARG POLYSCOPE_VERSION=//p' "${DOCKER_DIR}/Dockerfile")"

usage() {
  echo "Description:" 1>&2
  echo "  Builds and optionally pushes the simulator's Docker image." 1>&2
  echo "" 1>&2
  echo "Usage:" 1>&2
  echo "  $0 [OPTIONS]" 1>&2
  echo "" 1>&2
  echo "Options:" 1>&2
  echo "  -i, --image <name>       Image name, without a tag. Default: hirebotics/ursim, which is on Docker Hub" 1>&2
  echo "  -v, --version <version>  PolyScope version to build, also used as the tag. Default: ${DEFAULT_VERSION}" 1>&2
  echo "  -p, --push               Push the image after building. Run 'docker login' first." 1>&2
  echo "  -h, --help               Show this menu." 1>&2
  exit 1
}

require_value() {
  if [ -z "$2" ] || [[ "$2" == -* ]]; then
    echo "option '$1' needs a value" 1>&2
    usage
  fi
}

while [ "$#" -gt 0 ]; do
  case $1 in
    -i | --image)
      require_value "$@"
      shift
      IMAGE=$1
      ;;
    -v | --version)
      require_value "$@"
      shift
      VERSION=$1
      ;;
    -p | --push)
      PUSH=1
      ;;
    -h | --help)
      usage
      ;;
    *)
      echo "unknown option '$1'" 1>&2
      usage
      ;;
  esac
  shift
done

IMAGE="${IMAGE:-"hirebotics/ursim"}"
VERSION="${VERSION:-"${DEFAULT_VERSION}"}"
PUSH="${PUSH:-0}"
TAG="${IMAGE}:${VERSION}"

# UR only publishes the controller for amd64, so there is no arm64 image to build.
# An ARM Mac runs the amd64 image under emulation.
#
# --provenance=false leaves out an extra entry that docker adds to the image by default.
# With that entry, an ARM Mac looks for an arm64 image and fails to pull this one.
echo "building docker image ${TAG}"
docker build \
  --platform linux/amd64 \
  --provenance=false \
  --build-arg POLYSCOPE_VERSION="${VERSION}" \
  -t "${TAG}" \
  "${DOCKER_DIR}"

if [ "${PUSH}" == 1 ]; then
  echo "pushing docker image ${TAG}"
  docker push "${TAG}"
else
  echo "built ${TAG} on this machine only. To publish it, run this script with --push."
fi
