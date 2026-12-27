#!/bin/sh
# What the image runs. Node sizes its memory for a machine with plenty: in a container of 128 MB it
# would let the server grow past 260, and the system stops a container that does, in the middle of
# whatever it was doing. So with little memory (a limit on the container, or a small machine) it is
# told how much there is. Then the server also keeps fewer answers at once (src/services/small.js).
# VESTIGO_MEMORY_MB says another amount than the one found, and a --max-old-space-size of your own in
# NODE_OPTIONS is left alone.

# what there is, in MB: about half of a small machine's memory is the system's and its other programs'
mb=$(awk '/^MemTotal:/ { print int($2 * 0.6 / 1024) }' /proc/meminfo 2>/dev/null)
mb=${mb:-4096}
for f in /sys/fs/cgroup/memory.max /sys/fs/cgroup/memory/memory.limit_in_bytes; do
  limit=$(cat "$f" 2>/dev/null)
  case $limit in '' | *[!0-9]*) continue ;; esac # ("max": no limit)
  [ $((limit / 1048576)) -lt "$mb" ] && mb=$((limit / 1048576))
done
# (without zeros in front: the shell reads 0128 as an octal number, and stops)
case $VESTIGO_MEMORY_MB in '' | *[!0-9]*) ;; *) mb=$(echo "$VESTIGO_MEMORY_MB" | sed 's/^0*//'); mb=${mb:-0} ;; esac

case $NODE_OPTIONS in
  *max-old-space-size* | *max_old_space_size*) ;;
  *)
    if [ "$mb" -lt 512 ]; then
      # the rest is for Node itself, SQLite, and a backup being made
      heap=$((mb * 45 / 100))
      [ "$heap" -lt 40 ] && heap=40
      set -- "--max-old-space-size=$heap" --max-semi-space-size=1
    fi ;;
esac

# (--expose-gc: a quiet server gives back the memory a busy moment took, src/services/giveback.js)
exec node "$@" --expose-gc --disable-warning=ExperimentalWarning src/server.js
