import { fetchLiferay } from './apiClient';

/**
 * Helper to submit a batch job
 * Uses POST with UPSERT strategy in the body to bypass Liferay's native PUT-based NPE bugs.
 */
const submitBatch = async (endpoint, items, strategy = 'UPSERT') => {
    return await fetchLiferay(endpoint, {
        method: 'POST',
        body: JSON.stringify({
            items: items,
            createStrategy: strategy
        })
    });
};

/**
 * Poll for batch task status
 */
export const checkImportTaskStatus = async (importTaskId) => {
    return await fetchLiferay(`/o/headless-batch-engine/v1.0/import-task/${importTaskId}`);
};

/**
 * Poll until task is complete (COMPLETED or FAILED)
 */
export const waitForTaskComplete = async (importTaskId, onProgress = null) => {
    return new Promise((resolve, reject) => {
        const poll = async () => {
            try {
                const statusObj = await checkImportTaskStatus(importTaskId);
                if (onProgress) onProgress(statusObj);

                const state = statusObj.executionState;
                if (state === 'COMPLETED') {
                    resolve(statusObj);
                } else if (state === 'FAILED') {
                    console.error(`Batch Task ${importTaskId} FAILED:`, statusObj.errorMessage);
                    resolve(statusObj);
                } else {
                    setTimeout(poll, 1200);
                }
            } catch (err) {
                reject(err);
            }
        };
        poll();
    });
};

/**
 * Fetch the error/success details of an import task
 */
export const getImportTaskItems = async (importTaskId) => {
    return await fetchLiferay(`/o/headless-batch-engine/v1.0/import-task/${importTaskId}/import-task-items`);
};

/**
 * Upsert Roles using Batch API
 */
export const batchUpsertRoles = async (rolesData) => {
    return await submitBatch('/o/headless-admin-user/v1.0/roles/batch', rolesData, 'UPSERT');
};

/**
 * Upsert Users using Batch API
 */
export const batchUpsertUsers = async (usersData) => {
    return await submitBatch('/o/headless-admin-user/v1.0/user-accounts/batch', usersData, 'UPSERT');
};

/**
 * Upsert Object Entries using Batch API
 */
export const batchUpsertObjectEntries = async (objectName, entriesData) => {
    return await submitBatch(`/o/c/${objectName}/batch`, entriesData, 'UPSERT');
};
