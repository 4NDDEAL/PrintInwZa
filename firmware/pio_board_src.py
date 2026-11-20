Import("env")
import os

# Point PlatformIO's source directory to the board's Arduino sketch folder
# (firmware/gateway, firmware/node_a, or firmware/node_b) so .ino -> .cpp
# conversion and local headers work identically to Arduino IDE.
board_src = os.path.join(env.subst("$PROJECT_DIR"), "firmware", env.subst("$PIOENV"))
env.Replace(PROJECT_SRC_DIR=board_src, PROJECTSRC_DIR=board_src)
