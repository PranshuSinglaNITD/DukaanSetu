import axios from 'axios';
import * as SecureStore from 'expo-secure-store';

const PRODUCTION_URL = 'https://dukaansetu-tvey.onrender.com/api';

// Uses EXPO_PUBLIC_API_URL when set (.env locally or eas.json on cloud builds),
// and defaults to your live Render URL so builds never accidentally ship a LAN IP.
const BASE_URL = (process.env.EXPO_PUBLIC_API_URL || PRODUCTION_URL).replace(/\/$/, '');

const apiClient = axios.create({
  baseURL: BASE_URL,
  timeout: 65000, // Accommodates Render free-tier cold starts without hanging indefinitely
});

// Fallback JWT attachment in case a request fires before AuthContext sets default headers
apiClient.interceptors.request.use(
  async (config) => {
    if (config.headers && !config.headers.Authorization) {
      const token = await SecureStore.getItemAsync('userToken');
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
    }
    return config;
  },
  (error) => Promise.reject(error)
);

export default apiClient;