//! Which snapshots to keep. They are taken every two minutes, so the newest ones
//! alone would cover less than an hour of work; the last one of each hour and
//! day goes further back. Pinned ones are never counted nor removed.

use std::collections::HashSet;

use rusqlite::Connection;

use crate::error::Result;

const RECENT: usize = 15;
const HOURS: usize = 12;
const DAYS: usize = 14;

/// Deletes what is too old, with the versions only it held. Answers the names.
pub fn expire(db: &Connection) -> Result<Vec<String>> {
    let mut query = db.prepare_cached(
        "SELECT id, created_at, strftime('%F', created_at / 1000, 'unixepoch', 'localtime')
         FROM snapshot WHERE NOT pinned ORDER BY created_at DESC, id DESC",
    )?;
    let rows = query.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, i64>(1)? / 3_600_000,
            row.get::<_, String>(2)?,
        ))
    })?;
    let snapshots: Vec<_> = rows.collect::<std::result::Result<_, _>>()?;
    let expired = expired(&snapshots);
    for id in &expired {
        let versions = db
            .prepare_cached("SELECT version_id FROM snapshot_version WHERE snapshot_id = ?1")?
            .query_map([id], |row| row.get(0))?
            .collect::<std::result::Result<Vec<i64>, _>>()?;
        db.prepare_cached("DELETE FROM snapshot WHERE id = ?1")?
            .execute([id])?;
        for version in versions {
            db.prepare_cached(
                "DELETE FROM version WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM snapshot_version WHERE version_id = ?1)",
            )?
            .execute([version])?;
        }
    }
    Ok(expired)
}

/// `snapshots` are the name, hour and day of each, newest first.
fn expired(snapshots: &[(String, i64, String)]) -> Vec<String> {
    let mut hours = HashSet::new();
    let mut days = HashSet::new();
    let mut expired = Vec::new();
    for (index, (id, hour, day)) in snapshots.iter().enumerate() {
        let last_of_hour = hours.len() < HOURS && hours.insert(hour);
        let last_of_day = days.len() < DAYS && days.insert(day);
        if index >= RECENT && !last_of_hour && !last_of_day {
            expired.push(id.clone());
        }
    }
    expired
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recent_hourly_and_daily_snapshots_stay() {
        // Every 10 minutes for 30 days, newest first.
        let snapshots: Vec<_> = (0..30 * 144)
            .rev()
            .map(|index: i64| (index.to_string(), index / 6, (index / 144).to_string()))
            .collect();
        let gone: HashSet<_> = expired(&snapshots).into_iter().collect();
        let kept: Vec<i64> = snapshots
            .iter()
            .filter(|(id, ..)| !gone.contains(id))
            .map(|(id, ..)| id.parse().unwrap())
            .collect();
        // 15 recent ones hold the last of 3 hours and of today.
        assert_eq!(kept.len(), 15 + (HOURS - 3) + (DAYS - 1));
        assert_eq!(kept[..3], [4319, 4318, 4317]);
        assert_eq!(*kept.last().unwrap(), 17 * 144 - 1);
    }
}
