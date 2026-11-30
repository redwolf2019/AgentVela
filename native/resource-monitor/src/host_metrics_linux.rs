use super::Disk;
#[cfg(target_os = "linux")]
use super::Network;
use std::collections::HashSet;
#[cfg(target_os = "linux")]
use std::fs;
#[cfg(target_os = "linux")]
use std::path::Path;

fn local_filesystem(kind: &str) -> bool {
    matches!(
        kind,
        "ext2"
            | "ext3"
            | "ext4"
            | "xfs"
            | "btrfs"
            | "f2fs"
            | "vfat"
            | "exfat"
            | "ntfs"
            | "ntfs3"
            | "zfs"
            | "jfs"
            | "reiserfs"
            | "overlay"
    )
}

fn volume_id(device: &str) -> Option<String> {
    let (major, minor) = device.split_once(':')?;
    let major = u64::from(major.parse::<u32>().ok()?);
    let minor = u64::from(minor.parse::<u32>().ok()?);
    let device = ((major & 0xfff) << 8)
        | (minor & 0xff)
        | ((major & !0xfff) << 32)
        | ((minor & !0xff) << 12);
    Some(device.to_string())
}

#[cfg(target_os = "linux")]
fn disk_busy(disk: &sysinfo::Disk) -> Option<u64> {
    if !Path::new(disk.name()).starts_with("/dev") {
        return None;
    }
    let device = fs::canonicalize(disk.name()).ok()?;
    let name = device.file_name()?.to_str()?;
    busy_millis(&fs::read_to_string(format!("/sys/class/block/{name}/stat")).ok()?)
}

#[cfg(target_os = "linux")]
pub(super) fn disks() -> Option<Vec<Disk>> {
    let mounts = fs::read_to_string("/proc/self/mountinfo").ok()?;
    let mut discovered =
        sysinfo::Disks::new_with_refreshed_list_specifics(sysinfo::DiskRefreshKind::nothing());
    let mut volumes = mounted_volumes(&mounts);
    for disk in discovered.list_mut() {
        let kind = disk.file_system().to_string_lossy();
        if !local_filesystem(&kind) {
            continue;
        }
        let mount = disk.mount_point().to_string_lossy().into_owned();
        if !disk.refresh_specifics(sysinfo::DiskRefreshKind::nothing().with_storage()) {
            continue;
        }
        if let Some(volume) = volumes
            .iter_mut()
            .find(|volume| volume.mount_points.contains(&mount))
        {
            volume.total_bytes = disk.total_space();
            volume.available_bytes = disk.available_space();
            volume.busy_millis = disk_busy(disk);
        }
    }
    Some(volumes)
}

fn pseudo_filesystem(kind: &str) -> bool {
    matches!(
        kind,
        "proc"
            | "sysfs"
            | "devtmpfs"
            | "tmpfs"
            | "devpts"
            | "cgroup"
            | "cgroup2"
            | "securityfs"
            | "debugfs"
            | "tracefs"
            | "mqueue"
            | "hugetlbfs"
            | "pstore"
            | "configfs"
            | "bpf"
            | "nsfs"
            | "binfmt_misc"
            | "fusectl"
            | "rpc_pipefs"
            | "autofs"
            | "rootfs"
    )
}

fn mounted_volumes(mounts: &str) -> Vec<Disk> {
    let mut result = std::collections::BTreeMap::<String, Disk>::new();
    for line in mounts.lines() {
        let Some((mount, filesystem)) = line.split_once(" - ") else {
            continue;
        };
        let mut fields = mount.split_whitespace().skip(2);
        let (Some(device), Some(_root), Some(mount)) =
            (fields.next(), fields.next(), fields.next())
        else {
            continue;
        };
        let Some(kind) = filesystem.split_whitespace().next() else {
            continue;
        };
        if pseudo_filesystem(kind) {
            continue;
        }
        let Some(id) = volume_id(device) else {
            continue;
        };
        let mount = mount
            .replace("\\040", " ")
            .replace("\\011", "\t")
            .replace("\\012", "\n")
            .replace("\\134", "\\");
        let disk = result.entry(id.clone()).or_insert_with(|| Disk {
            id,
            mount_points: Vec::new(),
            total_bytes: 0,
            available_bytes: 0,
            busy_millis: None,
        });
        if !disk.mount_points.contains(&mount) {
            disk.mount_points.push(mount);
        }
    }
    result.into_values().collect()
}

fn busy_millis(stats: &str) -> Option<u64> {
    stats.split_whitespace().nth(9)?.parse().ok()
}

#[cfg(target_os = "linux")]
fn read_number(path: impl AsRef<Path>) -> Option<u64> {
    fs::read_to_string(path).ok()?.trim().parse().ok()
}

fn is_boundary(
    hardware: bool,
    index: u64,
    link: u64,
    visible: &HashSet<u64>,
    has_hardware: bool,
) -> bool {
    hardware || (!has_hardware && index != link && !visible.contains(&link))
}

#[cfg(target_os = "linux")]
pub(super) fn network() -> Option<Vec<Network>> {
    let entries = fs::read_dir("/sys/class/net").ok()?;
    let paths = entries
        .map(|entry| entry.map(|value| value.path()))
        .collect::<Result<Vec<_>, _>>()
        .ok()?;
    let indexes = paths
        .iter()
        .map(|path| read_number(path.join("ifindex")))
        .collect::<Option<HashSet<_>>>()?;
    let has_hardware = paths.iter().any(|path| path.join("device").exists());
    let mut result = Vec::new();
    for path in paths {
        if read_number(path.join("type"))? != 1 {
            continue;
        }
        let index = read_number(path.join("ifindex"))?;
        let link = read_number(path.join("iflink"))?;
        if !is_boundary(
            path.join("device").exists(),
            index,
            link,
            &indexes,
            has_hardware,
        ) {
            continue;
        }
        let name = path.file_name()?.to_str()?;
        let address = fs::read_to_string(path.join("address")).ok()?;
        result.push(Network {
            id: format!("{name}:{index}:{}", address.trim()),
            received_bytes: read_number(path.join("statistics/rx_bytes"))?,
            transmitted_bytes: read_number(path.join("statistics/tx_bytes"))?,
        });
    }
    if !has_hardware && result.len() != 1 {
        return None;
    }
    Some(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_hardware_and_namespace_boundaries_without_counting_virtual_layers() {
        let visible = HashSet::from([1, 2, 3, 4]);
        assert!(!is_boundary(false, 3, 9, &visible, true));
        assert!(is_boundary(true, 2, 2, &visible, true));
        assert!(is_boundary(false, 3, 9, &visible, false));
        assert!(!is_boundary(false, 3, 4, &visible, false));
        assert!(!is_boundary(false, 4, 4, &visible, false));
    }

    #[test]
    fn reads_busy_time_instead_of_weighted_io_time() {
        assert_eq!(busy_millis("1 2 3 4 5 6 7 8 0 120 900"), Some(120));
        assert_eq!(busy_millis("1 2"), None);
        assert_eq!(busy_millis("1 2 3 4 5 6 7 8 9 -1"), None);
    }

    #[test]
    fn lists_remote_mounts_without_exposing_credentials_or_probing_them() {
        let disks = mounted_volumes(
            "20 1 0:42 / /mnt/my\\040disk rw - cifs //user:secret@host/share rw\n21 1 0:42 / /work rw - cifs //user:secret@host/share rw\n22 1 8:1 / / rw - ext4 /dev/sda rw",
        );
        assert_eq!(disks.len(), 2);
        let remote = disks
            .iter()
            .find(|disk| disk.mount_points.contains(&"/work".into()))
            .unwrap();
        assert_eq!(remote.mount_points, ["/mnt/my disk", "/work"]);
        assert!(!remote.id.contains("secret"));
        assert_eq!(remote.total_bytes, 0);
        assert!(!local_filesystem("fuse.sshfs"));
        assert!(!local_filesystem("smb3"));
        assert!(local_filesystem("ext4"));
        assert_eq!(volume_id("8:1"), Some("2049".into()));
        assert_eq!(volume_id("invalid"), None);
        let overlays = mounted_volumes(
            "1 0 0:10 / /a rw - overlay overlay rw\n2 0 0:11 / /b rw - overlay overlay rw",
        );
        assert_eq!(overlays.len(), 2);
    }
}
