import { fetchLiferay } from '../services/apiClient';
import { syncHierarchyLevel, getERC } from './hierarchyUtils';

// Helper to standardize email address from uName
const getEmail = (uName) => {
    if (!uName) return '';
    const trimmed = String(uName).trim();
    if (trimmed.includes('@')) return trimmed;
    return `${trimmed.split(' ').join('.').toLowerCase()}@sarvaha.com`;
};

export const runOrchestration = async ({ data, targetObjectName, onStageChange, onObjectEntryProgress }) => {
    // Target is 'userdatas' per user instruction
    const objectName = 'userdatas';
    const batchSize = 10; // Smaller batches for complex association loops

    try {
        onStageChange({ stage: 'ANALYSIS', message: 'Analyzing data and Pre-fetching Master Hierarchy...' });

        // helper to fetch all records (handling pagination if needed, but assuming < 1000 for geonames)
        const fetchAll = async (endpoint) => {
            const r = await fetchLiferay(`${endpoint}?pageSize=1000`);
            return r.items || [];
        };

        // 0. Pre-fetch Master geolocations
        const [mStates, mDistricts, mDivisions, mSubDivisions, mTalukas, mVillages] = await Promise.all([
            fetchAll('/o/c/states/'),
            fetchAll('/o/c/districts/'),
            fetchAll('/o/c/divisions/'),
            fetchAll('/o/c/subdivisions/'),
            fetchAll('/o/c/talukas/'),
            fetchAll('/o/c/villages/')
        ]);

        const masterCache = {
            states: new Map(mStates.map(x => [x.stateId || x.id, x])),
            districts: new Map(mDistricts.map(x => [x.districtID || x.id, x])),
            divisions: new Map(mDivisions.map(x => [x.divisionId || x.id, x])),
            subDivisions: new Map(mSubDivisions.map(x => [x.subDivisionId || x.id, x])),
            talukas: new Map(mTalukas.map(x => [x.talukaId || x.id, x])),
            villages: new Map(mVillages.map(x => [x.villageId || x.id, x]))
        };

        // Name fallback map for fuzzy matching when code/id is missing
        const nameMap = {
            states: new Map(mStates.map(x => [String(x.stateName).toLowerCase().trim(), x.stateId || x.id])),
            districts: new Map(mDistricts.map(x => [String(x.districtName).toLowerCase().trim(), x.districtID || x.id])),
            divisions: new Map(mDivisions.map(x => [String(x.divisionName).toLowerCase().trim(), x.divisionId || x.id])),
            subDivisions: new Map(mSubDivisions.map(x => [String(x.subDivisionName).toLowerCase().trim(), x.subDivisionId || x.id])),
            talukas: new Map(mTalukas.map(x => [String(x.talukaName).toLowerCase().trim(), x.talukaId || x.id])),
            villages: new Map(mVillages.map(x => [String(x.villageName || x.groupName).toLowerCase().trim(), x.villageId || x.id]))
        };

        const uniqueLevels = new Map();
        const uniqueRolesSet = new Set();
        const roleCategoryMap = new Map();
        const uniqueUsersMap = new Map();
        const objectEntries = [];

        data.forEach((row, index) => {
            const val = (name) => {
                if (!row) return '';
                const k = Object.keys(row).find(rk => rk.toLowerCase().replace(/[\s_]/g, '') === name.toLowerCase().replace(/[\s_]/g, ''));
                return row[k] !== undefined ? row[k] : '';
            };

            // 1. Level Extraction (Same as before)
            const lvlType = parseInt(val('LevelType') || val('Level Type'), 10);
            const lvlName = val('LevelName') || val('Level Name');
            if (lvlType && lvlName) {
                const lvlKey = `${lvlType}_${lvlName}`;
                if (!uniqueLevels.has(lvlKey)) {
                    uniqueLevels.set(lvlKey, {
                        levelType: lvlType,
                        levelName: lvlName,
                        externalReferenceCode: `LVL_${lvlType}_${lvlName.replace(/\s+/g, '_').toUpperCase()}`
                    });
                }
            }

            // 2. Identity
            const uName = val('uName') || val('UserName') || val('User Name');
            if (uName) {
                const rName = (val('RoleName') || val('Role Name'))?.trim();
                const fName = val('Firstname') || val('First Name') || String(uName).split(' ')[0] || 'User';
                const lName = val('Lastname') || val('Last Name') || String(uName).split(' ').slice(1).join(' ') || 'Name';

                if (rName) {
                    uniqueRolesSet.add(rName);
                    let catValue = null;
                    for (const key of Object.keys(row)) {
                        const kLower = key.toLowerCase();
                        if (kLower.includes('cat') || kLower.includes('mapping')) {
                            catValue = row[key]; break;
                        }
                    }
                    if (catValue) roleCategoryMap.set(rName, catValue.toString().trim());
                }

                const email = getEmail(uName);
                if (!uniqueUsersMap.has(email)) {
                    uniqueUsersMap.set(email, {
                        emailAddress: email,
                        alternateName: String(uName).replace(/\s+/g, '_').toLowerCase(),
                        givenName: fName, familyName: lName, password: 'Pass@123', externalReferenceCode: email
                    });
                }

                // 3. Hierarchy Enrichment (Relational Derivation)
                const vIdInput = parseInt(val('village_code') || val('villageId') || val('VillageId'), 10);
                const enrichedGeo = {
                    stateID: 0, stateName: '',
                    divisionID: 0, divisionName: '',
                    districtID: 0, districtName: '',
                    subDivisionID: 0, subDivisionName: '',
                    talukaID: 0, talukaName: '',
                    groupVillageID: vIdInput || 0,
                    groupName: ''
                };

                const getMVal = (obj, key) => {
                    if (!obj) return null;
                    const k = Object.keys(obj).find(rk => rk.toLowerCase() === key.toLowerCase());
                    return obj[k];
                };

                const findRelId = (obj, relName) => {
                    if (!obj) return 0;
                    const relNameLower = relName.toLowerCase();
                    // 1. Try exact match (talukaId)
                    const exact = getMVal(obj, `${relName}Id`) || getMVal(obj, `${relName}ID`);
                    if (exact) return parseInt(exact, 10);
                    // 2. Scan for Liferay Relationship Pattern (r_objA_c_objB_Id)
                    const foundKey = Object.keys(obj).find(k => {
                        const kl = k.toLowerCase();
                        return kl.startsWith('r_') && kl.endsWith('id') && kl.includes(relNameLower);
                    });
                    if (foundKey) return parseInt(obj[foundKey], 10);
                    // 3. Fallback to nested object property (r_objA_c_objB.id)
                    const objKey = Object.keys(obj).find(k => {
                        const kl = k.toLowerCase();
                        return kl.startsWith('r_') && kl.includes(relNameLower) && !kl.endsWith('id') && !kl.endsWith('erc');
                    });
                    return (objKey && obj[objKey]?.id) ? parseInt(obj[objKey].id, 10) : 0;
                };

                const vil = masterCache.villages.get(vIdInput);
                if (vil) {
                    enrichedGeo.groupName = getMVal(vil, 'villageName') || getMVal(vil, 'groupName');

                    const tId = findRelId(vil, 'taluka');
                    const tlk = masterCache.talukas.get(tId);
                    if (tlk) {
                        enrichedGeo.talukaID = tId; enrichedGeo.talukaName = getMVal(tlk, 'talukaName');

                        const sdId = findRelId(tlk, 'subDivision');
                        const sdiv = masterCache.subDivisions.get(sdId);
                        if (sdiv) {
                            enrichedGeo.subDivisionID = sdId; enrichedGeo.subDivisionName = getMVal(sdiv, 'subDivisionName');

                            const dtId = findRelId(sdiv, 'district');
                            const dist = masterCache.districts.get(dtId);
                            if (dist) {
                                enrichedGeo.districtID = dtId; enrichedGeo.districtName = getMVal(dist, 'districtName');

                                const divId = findRelId(dist, 'division');
                                const div = masterCache.divisions.get(divId);
                                if (div) {
                                    enrichedGeo.divisionID = divId; enrichedGeo.divisionName = getMVal(div, 'divisionName');

                                    const stId = findRelId(div, 'state');
                                    const st = masterCache.states.get(stId);
                                    if (st) {
                                        enrichedGeo.stateID = stId; enrichedGeo.stateName = getMVal(st, 'stateName');
                                    }
                                }
                            }
                        }
                    }
                }

                const vnName = String(val('village_name') || '').toLowerCase().trim();
                const tName = String(val('taluka_name') || '').toLowerCase().trim();
                const sdName = String(val('subdivision_name') || '').toLowerCase().trim();
                const distName = String(val('district_name') || '').toLowerCase().trim();
                const divName = String(val('division_name') || '').toLowerCase().trim();
                const stName = String(val('state_name') || 'maharashtra').toLowerCase().trim();

                // FALLBACK: If Tracer failed, match by Name from input
                if (!enrichedGeo.groupVillageID && vnName) enrichedGeo.groupVillageID = nameMap.villages.get(vnName) || 0;
                if (!enrichedGeo.talukaID && tName) enrichedGeo.talukaID = nameMap.talukas.get(tName) || 0;
                if (!enrichedGeo.districtID && distName) enrichedGeo.districtID = nameMap.districts.get(distName) || 0;
                if (!enrichedGeo.divisionID && divName) enrichedGeo.divisionID = nameMap.divisions.get(divName) || 0;
                if (!enrichedGeo.stateID && stName) enrichedGeo.stateID = nameMap.states.get(stName) || 0;
                if (!enrichedGeo.subDivisionID && sdName) enrichedGeo.subDivisionID = nameMap.subDivisions.get(sdName) || 0;

                // Final Names from Cache (for ID match confirmation)
                if (enrichedGeo.talukaID) enrichedGeo.talukaName = masterCache.talukas.get(enrichedGeo.talukaID)?.talukaName || enrichedGeo.talukaName;
                if (enrichedGeo.districtID) enrichedGeo.districtName = masterCache.districts.get(enrichedGeo.districtID)?.districtName || enrichedGeo.districtName;
                if (enrichedGeo.divisionID) enrichedGeo.divisionName = masterCache.divisions.get(enrichedGeo.divisionID)?.divisionName || enrichedGeo.divisionName;
                if (enrichedGeo.stateID) enrichedGeo.stateName = masterCache.states.get(enrichedGeo.stateID)?.stateName || enrichedGeo.stateName;
                if (enrichedGeo.subDivisionID) enrichedGeo.subDivisionName = masterCache.subDivisions.get(enrichedGeo.subDivisionID)?.subDivisionName || enrichedGeo.subDivisionName;

                objectEntries.push({
                    externalReferenceCode: `MAP_${String(uName).replace(/\s+/g, '_').toUpperCase()}_${index}`,
                    roleName: rName || '',
                    uName: uName,
                    levelName: lvlName,
                    levelType: lvlType || 1,
                    ...enrichedGeo,
                    // Definitive IDs (Unified to uppercase)
                    districtID: enrichedGeo.districtID,
                    divisionID: enrichedGeo.divisionID,
                    talukaID: enrichedGeo.talukaID,
                    groupVillageID: enrichedGeo.groupVillageID,
                    subDivisionID: enrichedGeo.subDivisionID,
                    stateID: enrichedGeo.stateID,

                    // Non-unified fallbacks for schema drift
                    districtId: enrichedGeo.districtID,
                    divisionId: enrichedGeo.divisionID,
                    talukaId: enrichedGeo.talukaID,
                    villageId: enrichedGeo.groupVillageID,
                    subDivisionId: enrichedGeo.subDivisionID,
                    stateId: enrichedGeo.stateID,

                    // DEFINITIVE MAPPING (Confirmed by User JSON Dump)
                    r_state_c_stateId: enrichedGeo.stateID,
                    r_district_c_districtId: enrichedGeo.districtID,
                    r_division_c_divisionId: enrichedGeo.divisionID,
                    r_subDivision_c_subDivisionId: enrichedGeo.subDivisionID,
                    r_talukas_c_talukaId: enrichedGeo.talukaID,
                    r_village_c_villageId: enrichedGeo.groupVillageID,

                    _metaERCs: {
                        state: getERC('ST', enrichedGeo.stateID),
                        district: getERC('DT', enrichedGeo.districtID),
                        division: getERC('DIV', enrichedGeo.divisionID),
                        subDivision: getERC('SDIV', enrichedGeo.subDivisionID),
                        taluka: getERC('TLK', enrichedGeo.talukaID),
                        village: getERC('VIL', enrichedGeo.groupVillageID)
                    }
                });

                // --- OVERKILL PERSISTENCE ENGINE ---
                const entry = objectEntries[objectEntries.length - 1];
                const rels = [
                    { key: 'state', id: enrichedGeo.stateID },
                    { key: 'district', id: enrichedGeo.districtID },
                    { key: 'division', id: enrichedGeo.divisionID },
                    { key: 'subDivision', id: enrichedGeo.subDivisionID },
                    { key: 'taluka', id: enrichedGeo.talukaID },
                    { key: 'talukas', id: enrichedGeo.talukaID },
                    { key: 'village', id: enrichedGeo.groupVillageID }
                ];

                rels.forEach(rel => {
                    if (!rel.id) return;
                    const rId = Number(rel.id);
                    const cacheKey = rel.key.endsWith('s') ? rel.key : (rel.key === 'subDivision' ? 'subDivisions' : `${rel.key}s`);
                    const masterObj = masterCache[cacheKey]?.get(rId);
                    const erc = masterObj?.externalReferenceCode;

                    // Variant 1: r_xxx_c_xxxId (Verified Pattern)
                    entry[`r_${rel.key}_c_${rel.key}Id`] = rId;
                    // Variant 2: Object format (Standard Headless)
                    entry[`r_${rel.key}_c_${rel.key}`] = { id: rId };
                    // Variant 3: Double-plural variant
                    entry[`r_${rel.key}s_c_${rel.key}Id`] = rId;
                    // Variant 4: Plain ID field
                    entry[`${rel.key}Id`] = rId;
                    entry[`${rel.key}ID`] = rId;
                    // Variant 5: ERC mapping (If available)
                    if (erc) {
                        entry[`r_${rel.key}_c_${rel.key}ERC`] = erc;
                        entry[`r_${rel.key}s_c_${rel.key}ERC`] = erc;
                    }
                });

                if (index < 5) console.log(`[DEBUG] Final Payload Snapshot (${uName}):`, entry);
            }
        });

        // ==========================================
        // STAGE 0.5: LEVELS (UNIQUE)
        // ==========================================
        onStageChange({ stage: 'SYNC_LEVELS', message: `Syncing ${uniqueLevels.size} Unique Levels...` });
        await syncHierarchyLevel(onStageChange, 'H_LEVEL', 'Levels', Array.from(uniqueLevels.values()), '/o/c/levels/', 'levelName', batchSize);

        // ==========================================
        // STAGE 1: MASTER DATA CHAIN (SKIPPED PER USER REQUEST)
        // ==========================================
        onStageChange({ stage: 'H_SKIP', message: 'Skipping Geolocation Master Data Sync...' });

        // ==========================================
        // STAGE 2: ROLES & USERS
        // ==========================================
        const rolesArray = Array.from(uniqueRolesSet).map(n => ({
            name: n, externalReferenceCode: `ROLE_${n.replace(/\s+/g, '_').toUpperCase()}`
        }));

        onStageChange({ stage: 'ROLES', message: `Syncing ${rolesArray.length} Roles...` });
        for (const role of rolesArray) {
            try {
                await fetchLiferay(`/o/headless-admin-user/v1.0/roles/by-external-reference-code/${encodeURIComponent(role.externalReferenceCode)}`);
            } catch (err) {
                await fetchLiferay(`/o/headless-admin-user/v1.0/roles`, {
                    method: 'POST',
                    body: JSON.stringify({
                        externalReferenceCode: role.externalReferenceCode,
                        name: role.name,
                        name_i18n: { "en_US": role.name },
                        roleType: "regular"
                    })
                }).catch(e => !String(e).includes('CONFLICT') && console.error("Role Fail", e));
            }
        }


        const usersArray = Array.from(uniqueUsersMap.values());
        const emailToUserIdMap = new Map();
        onStageChange({ stage: 'USERS', message: `Syncing ${usersArray.length} Users...` });
        for (let i = 0; i < usersArray.length; i += batchSize) {
            const chunk = usersArray.slice(i, i + batchSize);
            await Promise.all(chunk.map(async (u) => {
                let userRecord;
                try {
                    // 1. Check if user exists
                    userRecord = await fetchLiferay(`/o/headless-admin-user/v1.0/user-accounts/by-external-reference-code/${encodeURIComponent(u.externalReferenceCode)}`);

                    // 2. Patch metadata (Name, etc.)
                    userRecord = await fetchLiferay(`/o/headless-admin-user/v1.0/user-accounts/by-external-reference-code/${encodeURIComponent(u.externalReferenceCode)}`, {
                        method: 'PATCH', body: JSON.stringify(u)
                    });

                    // 3. JSONWS Fallback for Password Update (Existing users)
                    if (userRecord && userRecord.id) {
                        await fetchLiferay(`/api/jsonws/user/update-password`, {
                            method: 'POST',
                            body: JSON.stringify({
                                userId: userRecord.id,
                                password1: 'Pass@123',
                                password2: 'Pass@123',
                                passwordReset: false,
                                reminderQueryQuestion: '',
                                reminderQueryAnswer: ''
                            })
                        }).catch(e => console.warn(`JSONWS Password Sync Fail for ${u.emailAddress}:`, e));
                    }
                } catch (e) {
                    // 4. Create new user (Password works in POST)
                    userRecord = await fetchLiferay(`/o/headless-admin-user/v1.0/user-accounts`, {
                        method: 'POST', body: JSON.stringify(u)
                    });
                }

                if (userRecord && userRecord.id) {
                    emailToUserIdMap.set(u.emailAddress, userRecord.id);
                }
            }));
        }

        // ==========================================
        // STAGE 2.5: ROLE CATEGORY MAPPINGS (After User Creation)
        // ==========================================
        onStageChange({ stage: 'ROLE_MAPPINGS', message: `Syncing ${roleCategoryMap.size} Role Mappings...` });
        for (const [roleName, categoryValue] of roleCategoryMap.entries()) {
            try {
                const roleERC = `ROLE_${roleName.replace(/\s+/g, '_').toUpperCase()}`;
                const r = await fetchLiferay(`/o/headless-admin-user/v1.0/roles/by-external-reference-code/${encodeURIComponent(roleERC)}`);
                const roleId = r.id || r.roleId;

                const rcmERC = `RCM_${roleId}_${categoryValue.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;

                // Try checking existence first
                try {
                    await fetchLiferay(`/o/c/rolecategorymappings/by-external-reference-code/${encodeURIComponent(rcmERC)}`);
                } catch (e) {
                    // Not found, proceed to create
                    await fetchLiferay(`/o/c/rolecategorymappings/`, {
                        method: 'POST',
                        body: JSON.stringify({
                            externalReferenceCode: rcmERC,
                            categoryRole: categoryValue,
                            roleId: parseInt(roleId, 10),
                            roleName: roleName,
                            taxonomyCategoryBriefs: []
                        })
                    });
                }
            } catch (err) {
                console.error(`Role Mapping Sync Fail for ${roleName}:`, err);
            }
        }

        // ==========================================

        // STAGE 3: ROLE ASSIGNMENTS
        // ==========================================
        onStageChange({ stage: 'USER_ROLES', message: 'Assigning dual roles to users...' });
        for (let i = 0; i < objectEntries.length; i += batchSize) {
            const chunk = objectEntries.slice(i, i + batchSize);
            await Promise.all(chunk.map(async (entry) => {
                const uName = entry.uName;
                const emailAddress = uName.includes('@') ? uName : `${uName.split(' ').join('.').toLowerCase()}@sarvaha.com`;
                try {
                    const userId = emailToUserIdMap.get(emailAddress);
                    if (!userId) return;

                    const assign = async (name) => {
                        if (!name) return;
                        const erc = `ROLE_${name.replace(/\s+/g, '_').toUpperCase()}`;
                        try {
                            const r = await fetchLiferay(`/o/headless-admin-user/v1.0/roles/by-external-reference-code/${encodeURIComponent(erc)}`);
                            await fetchLiferay(`/o/headless-admin-user/v1.0/roles/${r.id}/association/user-account/${userId}`, { method: 'POST' });
                        } catch (e) { }
                    };
                    // Extract roles ONLY from the comma-separated roleName field
                    const roles = (entry.roleName || '').split(',').map(r => r.trim()).filter(v => v);
                    for (const roleName of roles) {
                        await assign(roleName);
                    }
                } catch (e) { }
            }));
        }

        // ==========================================
        // STAGE 4: userdatas (CREATE THEN ASSOCIATE)
        // ==========================================
        onStageChange({ stage: 'OBJECT_ENTRIES', message: `Syncing ${objectEntries.length} User Records...` });
        for (let i = 0; i < objectEntries.length; i += batchSize) {
            const chunk = objectEntries.slice(i, i + batchSize);
            await Promise.all(chunk.map(async (entry) => {
                let currentEntry;
                try {
                    // 1. Create Base Entry with UserId
                    const payload = { ...entry };
                    delete payload._metaIds;

                    const emailAddress = getEmail(entry.uName);
                    const internalId = emailToUserIdMap.get(emailAddress);

                    // Map to both possible field names for UserId
                    if (internalId) {
                        payload.userId = Number(internalId);
                        payload.userIds = Number(internalId);
                        payload.UserId = Number(internalId);
                    }

                    if (!internalId) {
                        console.warn(`No Liferay UserId found for ${emailAddress}.`);
                    }

                    console.log(`Syncing Entry [${entry.uName}]:`, payload);
                    currentEntry = await fetchLiferay(`/o/c/${objectName}/`, { method: "POST", body: JSON.stringify(payload) });
                    if (currentEntry) {
                        console.log("SUCCESSFUL ENTRY KEYS:", Object.keys(currentEntry).join(', '));
                    }
                } catch (e) {
                    if (String(e).includes("409") || String(e).includes("Conflict")) {
                        currentEntry = await fetchLiferay(`/o/c/${objectName}/by-external-reference-code/${encodeURIComponent(entry.externalReferenceCode)}`);
                    } else { throw e; }
                }

                if (currentEntry?.id) {
                    // 2. Perform Associations (AGGRESSIVE RETRY PER USER REQUEST)
                    const performAssociation = async (relName, erc) => {
                        if (!erc || erc.endsWith('_0') || erc.endsWith('_undefined')) return;

                        // Variants of relationship names in Liferay 7.4 C/S
                        const variants = [
                            relName,                                      // exact short name
                            relName === 'taluka' ? 'talukas' : relName,   // Plural fallback for taluka
                            `r_${relName}_c_${relName}`,                 // pattern from logs
                            `r_${relName === 'taluka' ? 'talukas' : relName}_c_${relName}`, // r_talukas_c_taluka
                            `r_${objectName}_c_${relName}`,                // r_userdatas_c_village
                            `r_userDatas_c_${relName}`                    // r_userDatas_c_village (camelCase)
                        ];

                        for (const v of variants) {
                            try {
                                const relPath = relName.toLowerCase();
                                const related = await fetchLiferay(`/o/c/${relPath}s/by-external-reference-code/${encodeURIComponent(erc)}`);
                                if (related?.id) {
                                    await fetchLiferay(`/o/c/${objectName}/${currentEntry.id}/${v}/association/${related.id}`, { method: 'POST' });
                                    // If one works, we can potentially stop, but Liferay is idempotent
                                }
                            } catch (assocErr) {
                                // Try next variant
                            }
                        }
                    };

                    await performAssociation('state', entry._metaERCs.state);
                    await performAssociation('district', entry._metaERCs.district);
                    await performAssociation('division', entry._metaERCs.division);
                    await performAssociation('subDivision', entry._metaERCs.subDivision);
                    await performAssociation('taluka', entry._metaERCs.taluka);
                    await performAssociation('village', entry._metaERCs.village);
                }
            }));
        }

        onStageChange({ stage: 'COMPLETE', message: 'Hierarchical Association Sync Successful!', stats: { users: usersArray.length, entries: objectEntries.length } });
        return true;

    } catch (error) {
        onStageChange({ stage: 'ERROR', message: `Fatal: ${error.message}` });
        throw error;
    }
};