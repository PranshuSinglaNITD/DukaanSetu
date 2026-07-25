import axios from 'axios';

const BASE_URL = 'https://dukaansetu-tvey.onrender.com/api';

const apiClient = axios.create({
  baseURL: BASE_URL,
});

export default apiClient;