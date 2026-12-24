#!/bin/sh
exec /bin/sh "$(dirname "$0")/.agents/skills/jobtrail/scripts/setup.sh" --dashboard-only "$@"
