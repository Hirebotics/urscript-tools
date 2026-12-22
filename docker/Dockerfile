# The PolyScope 5 robot controller by itself, for running URScript without a robot.
# It comes from UR's own simulator image, without the pendant and everything else that image runs.
#
# We don't use UR's image directly because it has no setting to run the robot faster than real time.
# It is also about ten times the size, and running the pendant takes far more memory.
#
# Build and publish it with:
#   docker build --platform linux/amd64 -t hirebotics/ursim:5.26.3 docker
#   docker push hirebotics/ursim:5.26.3

ARG POLYSCOPE_VERSION=5.26.3

FROM universalrobots/ursim_e-series:${POLYSCOPE_VERSION} AS ursim

FROM debian:bookworm-slim

# An ARG set before the first FROM is only visible to FROM lines. Repeating it without a value brings in the one set above.
ARG POLYSCOPE_VERSION
ARG ROBOT=UR10

COPY --from=ursim /ursim/URControl /ursim/URControl
COPY --from=ursim /usr/local/urcontrol/dynlibs /usr/local/urcontrol/dynlibs
COPY --from=ursim /ursim/.urcontrol /ursim/.urcontrol

# PolyScope normally writes safety.conf, and the controller doesn't run without a valid one.
COPY safety.conf /ursim/.urcontrol/safety.conf
RUN ln -s urcontrol.conf.${ROBOT} /ursim/.urcontrol/urcontrol.conf

# The controller reads its settings from .urcontrol in the home folder.
ENV HOME=/ursim

# The start command below needs the version when the container runs, and an ARG only exists during the build.
ENV POLYSCOPE_VERSION=${POLYSCOPE_VERSION}

# The real time the controller takes for each 2 ms cycle, in microseconds, so a lower number runs the robot faster.
ENV SIM_CYCLE_PERIOD=2000

EXPOSE 30001 30002 30003 30004

# exec makes the controller the container's main process, so `docker stop` reaches it.
ENTRYPOINT ["/bin/sh", "-c", "exec /ursim/URControl --marketing-version ${POLYSCOPE_VERSION} --run-simulated --sim-cycle-period ${SIM_CYCLE_PERIOD}"]
