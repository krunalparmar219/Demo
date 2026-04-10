export const LIFERAY_BASE_URL = window.Liferay ? window.Liferay.ThemeDisplay.getPortalURL() : 'http://localhost:8080';

// In local dev we use the test basic auth from memory, otherwise we use Liferay's standard auth token mechanism.
const getAuthHeaders = () => {
    if (process.env.NODE_ENV === 'development') {
        return {
            'Authorization': 'Basic dGVzdEBsaWZlcmF5LmNvbTp0ZXN0' // test@liferay.com:test
        };
    }

    // If deployed in Liferay
    if (window.Liferay && window.Liferay.authToken) {
        return {
            'x-csrf-token': window.Liferay.authToken
        };
    }

    return {};
};

export const fetchLiferay = async (endpoint, options = {}) => {
    const url = `${LIFERAY_BASE_URL}${endpoint}`;

    const headers = {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
        ...(options.headers || {})
    };

    const response = await fetch(url, { ...options, headers });

    if (!response.ok) {
        let errorMsg = response.statusText;
        try {
            const errorJson = await response.json();
            errorMsg = errorJson.message || JSON.stringify(errorJson) || errorMsg;
        } catch (e) {
            // Not JSON
        }
        throw new Error(`Liferay API Error (${response.status}): ${errorMsg}`);
    }

    // Handle empty responses (like 204 No Content text/plain)
    const text = await response.text();
    return text ? JSON.parse(text) : {};
};
