// Launcher stub for ~/Applications/Commonplace.app.
//
// This must be a real compiled binary, not a shell script: macOS TCC attributes
// Desktop-folder access to the executing binary, and a /bin/bash launcher gets
// silently denied (the app just never starts). A binary with its own bundle id
// gets attributed to com.quipo.commonplace.launcher and prompts properly instead.
//
// scripts/make-app.js compiles this and passes in PROJ, the project folder.

#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

#ifndef PROJ
#error "Build this with scripts/make-app.js, which sets PROJ"
#endif

int main(void) {
    const char *home = getenv("HOME");
    char log[1024];
    snprintf(log, sizeof log, "%s/Library/Logs/commonplace-launch.log",
             home ? home : "/tmp");

    freopen(log, "a", stdout);
    freopen(log, "a", stderr);

    // LaunchServices starts apps with PATH=/usr/bin:/bin:/usr/sbin:/sbin, which
    // has no node — so launching from Finder/Dock/qcommand dies with
    // "env: node: No such file or directory" even though a shell launch works.
    setenv("PATH", "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin", 1);

    if (chdir(PROJ) != 0) {
        perror("commonplace: chdir " PROJ);
        return 1;
    }

    // These repair Electron's signature and install; see scripts/.
    system("node scripts/ensure-electron.js && node scripts/ensure-signature.js");

    // Deliberately wait on Electron rather than exec'ing into it: this process
    // is the one macOS identifies as Commonplace.app, and qcommand focuses an already
    // running app by finding that process and then walking to the descendant
    // that owns a window. Quoted in case the project ever moves to a path with a space.
    int rc = system("'" PROJ "/node_modules/.bin/electron' .");
    if (rc != 0) fprintf(stderr, "commonplace: electron exited with status %d\n", rc);
    return rc == 0 ? 0 : 1;
}
