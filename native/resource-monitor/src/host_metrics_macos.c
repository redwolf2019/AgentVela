#include <SystemConfiguration/SystemConfiguration.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mount.h>
#include <sys/sysctl.h>
#include <net/if.h>
#include <net/route.h>

static int read_interface(void *context, void (*visit)(void *, const char *, uint64_t, uint64_t), const char *name) {
    unsigned index = if_nametoindex(name);
    if (!index) return 0;
    int mib[] = {CTL_NET, PF_ROUTE, 0, 0, NET_RT_IFLIST2, (int)index};
    size_t size = 0;
    if (sysctl(mib, 6, NULL, &size, NULL, 0) != 0 || size < sizeof(struct if_msghdr2)) return -1;
    void *buffer = malloc(size);
    if (!buffer) return -1;
    int status = sysctl(mib, 6, buffer, &size, NULL, 0);
    if (status != 0 || size < sizeof(struct if_msghdr2)) { free(buffer); return -1; }
    struct if_msghdr2 *row = buffer;
    if (row->ifm_type != RTM_IFINFO2 || row->ifm_index != index) { free(buffer); return -1; }
    visit(context, name, row->ifm_data.ifi_ibytes, row->ifm_data.ifi_obytes);
    free(buffer);
    return 0;
}

int t3_host_network(void *context, void (*visit)(void *, const char *, uint64_t, uint64_t)) {
    CFArrayRef interfaces = SCNetworkInterfaceCopyAll();
    if (!interfaces) return -1;
    for (CFIndex i = 0; i < CFArrayGetCount(interfaces); i++) {
        SCNetworkInterfaceRef interface = (SCNetworkInterfaceRef)CFArrayGetValueAtIndex(interfaces, i);
        CFStringRef type = SCNetworkInterfaceGetInterfaceType(interface);
        if (!type || (!CFEqual(type, kSCNetworkInterfaceTypeEthernet) &&
                      !CFEqual(type, kSCNetworkInterfaceTypeIEEE80211))) continue;
        CFStringRef name = SCNetworkInterfaceGetBSDName(interface);
        char buffer[256];
        if (name && CFStringGetCString(name, buffer, sizeof(buffer), kCFStringEncodingUTF8)) {
            if (read_interface(context, visit, buffer) != 0) { CFRelease(interfaces); return -1; }
        }
    }
    CFRelease(interfaces);
    return 0;
}

int t3_host_disks(void *context, void (*visit)(void *, const char *, const char *, uint64_t, uint64_t, uint64_t)) {
    int count = getfsstat(NULL, 0, MNT_NOWAIT);
    if (count <= 0 || count > 4096) return -1;
    struct statfs *rows = calloc((size_t)count, sizeof(*rows));
    if (!rows) return -1;
    int actual = getfsstat(rows, count * (int)sizeof(*rows), MNT_NOWAIT);
    if (actual < 0 || actual > count) { free(rows); return -1; }
    for (int i = 0; i < actual; i++) {
        struct statfs *row = &rows[i];
        if ((row->f_flags & MNT_LOCAL) == 0 || !strncmp(row->f_fstypename, "devfs", 6)) continue;
        int primary = !strcmp(row->f_mntonname, "/") || !strcmp(row->f_mntonname, "/System/Volumes/Data");
        if (!primary && ((row->f_flags & MNT_DONTBROWSE) || !strncmp(row->f_mntonname, "/System/Volumes/", 16))) continue;
        struct statfs current;
        if (statfs(row->f_mntonname, &current) != 0) {
            visit(context, row->f_mntonname, row->f_mntfromname, (uint32_t)row->f_fsid.val[0], 0, 0);
            continue;
        }
        row = &current;
        if (row->f_blocks == 0 || row->f_bsize == 0 || row->f_blocks > UINT64_MAX / row->f_bsize || row->f_bavail > UINT64_MAX / row->f_bsize) {
            visit(context, row->f_mntonname, row->f_mntfromname, (uint32_t)row->f_fsid.val[0], 0, 0);
            continue;
        }
        uint64_t id = (uint32_t)row->f_fsid.val[0];
        visit(context, row->f_mntonname, row->f_mntfromname, id, row->f_blocks * row->f_bsize, row->f_bavail * row->f_bsize);
    }
    free(rows);
    return 0;
}
