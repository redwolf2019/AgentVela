use super::{Disk, Network};
use std::ffi::{CStr, c_char, c_void};

unsafe extern "C" {
    fn t3_host_network(
        context: *mut c_void,
        visit: extern "C" fn(*mut c_void, *const c_char, u64, u64),
    ) -> i32;
    fn t3_host_disks(
        context: *mut c_void,
        visit: extern "C" fn(*mut c_void, *const c_char, *const c_char, u64, u64, u64),
    ) -> i32;
}

extern "C" fn visit_network(
    context: *mut c_void,
    name: *const c_char,
    received: u64,
    transmitted: u64,
) {
    // Both pointers remain valid for the synchronous native callback.
    let networks = unsafe { &mut *context.cast::<Vec<Network>>() };
    let id = unsafe { CStr::from_ptr(name) }
        .to_string_lossy()
        .into_owned();
    networks.push(Network {
        id,
        received_bytes: received,
        transmitted_bytes: transmitted,
    });
}

extern "C" fn visit_disk(
    context: *mut c_void,
    mount: *const c_char,
    device: *const c_char,
    id: u64,
    total: u64,
    available: u64,
) {
    // The native visitor borrows both pointers synchronously for this call only.
    let disks = unsafe { &mut *context.cast::<Vec<Disk>>() };
    let mount = unsafe { CStr::from_ptr(mount) }
        .to_string_lossy()
        .into_owned();
    let id = id.to_string();
    if let Some(disk) = disks.iter_mut().find(|disk| disk.id == id) {
        if !disk.mount_points.contains(&mount) {
            disk.mount_points.push(mount);
        }
    } else {
        disks.push(Disk {
            id,
            mount_points: vec![mount],
            total_bytes: total,
            available_bytes: available,
            device: unsafe { CStr::from_ptr(device) }
                .to_string_lossy()
                .into_owned(),
            can_aggregate: false,
        });
    }
}

pub(super) fn network() -> Option<Vec<Network>> {
    let mut networks = Vec::<Network>::new();
    if unsafe { t3_host_network((&raw mut networks).cast(), visit_network) } != 0 {
        return None;
    }
    networks.sort_by(|left, right| left.id.cmp(&right.id));
    networks.dedup_by(|left, right| left.id == right.id);
    Some(networks)
}

pub(super) fn disks() -> Option<Vec<Disk>> {
    let mut disks = Vec::<Disk>::new();
    (unsafe { t3_host_disks((&raw mut disks).cast(), visit_disk) } == 0).then_some(disks)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::CString;

    #[test]
    fn merges_mount_aliases_without_duplicating_volumes() {
        let mut disks = Vec::<Disk>::new();
        let mount = CString::new("/Volumes/data").unwrap();
        let alias = CString::new("/work").unwrap();
        let device = CString::new("/dev/disk3s5").unwrap();
        visit_disk(
            (&raw mut disks).cast(),
            mount.as_ptr(),
            device.as_ptr(),
            42,
            100,
            30,
        );
        visit_disk(
            (&raw mut disks).cast(),
            mount.as_ptr(),
            device.as_ptr(),
            42,
            100,
            30,
        );
        visit_disk(
            (&raw mut disks).cast(),
            alias.as_ptr(),
            device.as_ptr(),
            42,
            100,
            30,
        );
        assert_eq!(disks.len(), 1);
        assert_eq!(disks[0].mount_points, ["/Volumes/data", "/work"]);
        assert_eq!(disks[0].device, "/dev/disk3s5");
    }
}
