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
pub(super) fn disks() -> Option<Vec<Disk>> {
    let mounts = fs::read_to_string("/proc/self/mountinfo").ok()?;
    let mut discovered =
        sysinfo::Disks::new_with_refreshed_list_specifics(sysinfo::DiskRefreshKind::nothing());
    let mut volumes = mounted_volumes(&mounts);
    for disk in discovered.list_mut() {
        let mount = disk.mount_point().to_string_lossy().into_owned();
        let Some(volume) = volumes
            .iter_mut()
            .find(|volume| volume.mount_points.contains(&mount))
        else {
            continue;
        };
        if !disk.refresh_specifics(sysinfo::DiskRefreshKind::nothing().with_storage()) {
            continue;
        }
        volume.total_bytes = disk.total_space();
        volume.available_bytes = disk.available_space();
        let block = std::path::PathBuf::from(format!("/sys/dev/block/{}", volume.device));
        volume.can_aggregate &= block.try_exists().ok() == Some(true)
            && block.join("dm").try_exists().ok() == Some(false);
    }
    Some(volumes)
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
        let mut filesystem = filesystem.split_whitespace();
        let (Some(kind), Some(source)) = (filesystem.next(), filesystem.next()) else {
            continue;
        };
        if kind == "overlay"
            || device.starts_with("7:")
            || source.starts_with("/dev/zram")
            || (!local_filesystem(kind) && !source.starts_with("/dev/"))
        {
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
            device: device.into(),
            can_aggregate: local_filesystem(kind)
                && !matches!(kind, "btrfs" | "zfs")
                && !device.starts_with("0:"),
        });
        if !disk.mount_points.contains(&mount) {
            disk.mount_points.push(mount);
        }
    }
    result.into_values().collect()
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
    fn excludes_remote_and_virtual_mounts_and_marks_shared_storage() {
        let disks = mounted_volumes(
            "20 1 0:42 / /mnt/my\\040disk rw - cifs //user:secret@host/share rw\n21 1 0:42 / /work rw - cifs //user:secret@host/share rw\n22 1 8:1 / / rw - ext4 /dev/sda rw",
        );
        assert_eq!(disks.len(), 1);
        assert_eq!(disks[0].mount_points, ["/"]);
        assert!(disks[0].can_aggregate);
        assert!(!local_filesystem("fuse.sshfs"));
        assert!(!local_filesystem("smb3"));
        assert!(local_filesystem("ext4"));
        assert_eq!(volume_id("8:1"), Some("2049".into()));
        assert_eq!(volume_id("invalid"), None);
        let overlays = mounted_volumes(
            "1 0 0:10 / /a rw - overlay overlay rw\n2 0 0:11 / /b rw - overlay overlay rw",
        );
        assert!(overlays.is_empty());
        assert!(mounted_volumes("1 0 7:0 / /image rw - ext4 /dev/loop0 rw").is_empty());
        let shared = mounted_volumes("1 0 0:10 / /data rw - btrfs /dev/sda rw");
        assert!(!shared[0].can_aggregate);
        let unknown = mounted_volumes("1 0 0:10 / /ntfs rw - fuseblk /dev/sda1 rw");
        assert_eq!(unknown[0].mount_points, ["/ntfs"]);
        assert!(!unknown[0].can_aggregate);
        let aliases = mounted_volumes(
            "1 0 8:1 / / rw - ext4 /dev/sda rw\n2 0 8:1 / /alias rw - ext4 /dev/sda rw",
        );
        assert_eq!(aliases.len(), 1);
        assert_eq!(aliases[0].mount_points, ["/", "/alias"]);
    }
}
