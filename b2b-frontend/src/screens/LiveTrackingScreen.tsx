import React, { useEffect, useState, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Alert,
  Platform,
  Linking,
  Animated,
  Modal,
  TextInput,
  ActivityIndicator,
  KeyboardAvoidingView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import MapView, { Marker, Polyline } from 'react-native-maps';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import io, { Socket } from 'socket.io-client';
import * as Location from 'expo-location';
import apiClient from '../api/client';

type MapViewRef = React.ComponentRef<typeof MapView>;

const MARK_DELIVERED_ENDPOINT = '/shipments/delivered';
const SOCKET_URL = (apiClient.defaults.baseURL || '').replace(/\/api\/?$/, '');
const MAX_TRAIL_POINTS = 400;

interface Coords {
  latitude: number;
  longitude: number;
}

const calculateDistanceKm = (lat1: number, lon1: number, lat2: number, lon2: number) => {
  const R = 6371;
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * (Math.PI / 180)) *
      Math.cos(lat2 * (Math.PI / 180)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

export default function LiveTrackingScreen({ route, navigation }: any) {
  const {
    shipmentId,
    driverName,
    driverPhone,
    vehicleNumber,
    sellerId,
    sellerName,
    dispatchedWeightKg,
    productName,
    destinationCoords,
  } = route?.params || {};

  const [location, setLocation] = useState<Coords>({ latitude: 28.6139, longitude: 77.209 });
  const [routeTrail, setRouteTrail] = useState<Coords[]>([]);
  const [destination] = useState<Coords>(
    destinationCoords?.latitude && destinationCoords?.longitude
      ? destinationCoords
      : { latitude: 28.63, longitude: 77.22 }
  );

  const [distanceRemaining, setDistanceRemaining] = useState('Calculating...');
  const [progressPct, setProgressPct] = useState(15);
  const [isConnected, setIsConnected] = useState(false);
  const [isDriving, setIsDriving] = useState(false);
  const [followTruck, setFollowTruck] = useState(true);

  // Confirm Delivery Modal State
  const [deliverModalVisible, setDeliverModalVisible] = useState(false);
  const [receivedWeight, setReceivedWeight] = useState(
    dispatchedWeightKg ? String(dispatchedWeightKg) : ''
  );
  const [submittingDelivery, setSubmittingDelivery] = useState(false);

  const mapRef = useRef<MapViewRef>(null);
  const socketRef = useRef<Socket | null>(null);
  const locationSubRef = useRef<Location.LocationSubscription | null>(null);
  const initialDistanceRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);
  const pulseAnim = useRef(new Animated.Value(1)).current;

  if (!shipmentId) {
    return (
      <SafeAreaView style={styles.container} edges={['top']}>
        <View style={styles.fallbackCenter}>
          <Ionicons name="alert-circle-outline" size={44} color="#94a3b8" />
          <Text style={styles.fallbackText}>Missing shipment ID for live tracking.</Text>
          <TouchableOpacity style={styles.fallbackBtn} onPress={() => navigation.goBack()}>
            <Text style={styles.btnTextWhite}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const updateMetrics = useCallback(
    (lat: number, lng: number) => {
      const dist = calculateDistanceKm(lat, lng, destination.latitude, destination.longitude);

      if (initialDistanceRef.current === null && dist > 0) {
        initialDistanceRef.current = dist;
      }

      if (dist < 0.5) {
        setDistanceRemaining('Arriving Now');
        setProgressPct(100);
      } else {
        setDistanceRemaining(`${dist.toFixed(1)} km away`);
        if (initialDistanceRef.current && initialDistanceRef.current > 0) {
          const pct = Math.round(
            Math.min(95, Math.max(10, ((initialDistanceRef.current - dist) / initialDistanceRef.current) * 100))
          );
          setProgressPct(pct);
        }
      }
    },
    [destination.latitude, destination.longitude]
  );

  const centerOnCoords = useCallback((coords: Coords) => {
    mapRef.current?.animateToRegion(
      {
        ...coords,
        latitudeDelta: 0.03,
        longitudeDelta: 0.03,
      },
      500
    );
  }, []);

  // ─── 1. SOCKET & PULSE ANIMATION ──────────────────────────────────────────
  useEffect(() => {
    isMountedRef.current = true;

    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 0.35, duration: 800, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
      ])
    );
    pulseLoop.start();

    if (!SOCKET_URL) {
      console.warn('LiveTracking: SOCKET_URL could not be derived from apiClient.defaults.baseURL');
      return () => {
        isMountedRef.current = false;
        pulseLoop.stop();
      };
    }

    const socket = io(SOCKET_URL, {
      reconnectionAttempts: 10,
      reconnectionDelay: 2000,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      if (!isMountedRef.current) return;
      setIsConnected(true);
      socket.emit('join_tracking', shipmentId);
    });

    socket.on('location_changed', (newCoords: { lat: number; lng: number }) => {
      if (!isMountedRef.current) return;
      if (typeof newCoords?.lat !== 'number' || typeof newCoords?.lng !== 'number') return;

      const nextPoint: Coords = { latitude: newCoords.lat, longitude: newCoords.lng };
      setLocation(nextPoint);
      setRouteTrail((prev) => [...prev.slice(-(MAX_TRAIL_POINTS - 1)), nextPoint]);
      updateMetrics(nextPoint.latitude, nextPoint.longitude);

      if (followTruck) {
        centerOnCoords(nextPoint);
      }
    });

    socket.on('disconnect', () => {
      if (isMountedRef.current) setIsConnected(false);
    });

    socket.on('connect_error', (err) => {
      console.warn('Socket connect error:', err.message);
      if (isMountedRef.current) setIsConnected(false);
    });

    return () => {
      isMountedRef.current = false;
      pulseLoop.stop();
      if (locationSubRef.current) {
        locationSubRef.current.remove();
        locationSubRef.current = null;
      }
      socket.disconnect();
    };
  }, [shipmentId, updateMetrics, followTruck, centerOnCoords, pulseAnim]);

  // ─── 2. GPS BROADCAST TOGGLE (TEST / DRIVER SIMULATOR) ───────────────────
  const stopDriving = () => {
    if (locationSubRef.current) {
      locationSubRef.current.remove();
      locationSubRef.current = null;
    }
    setIsDriving(false);
  };

  const toggleDriving = async () => {
    if (isDriving) {
      stopDriving();
      return;
    }

    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission Denied', 'Location access is required to broadcast GPS.');
        return;
      }

      setIsDriving(true);

      const initialLoc = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });

      if (!isMountedRef.current) return;

      const startCoords: Coords = {
        latitude: initialLoc.coords.latitude,
        longitude: initialLoc.coords.longitude,
      };
      setLocation(startCoords);
      setRouteTrail([startCoords]);
      updateMetrics(startCoords.latitude, startCoords.longitude);
      centerOnCoords(startCoords);

      const sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 4000, distanceInterval: 5 },
        (loc) => {
          const next: Coords = {
            latitude: loc.coords.latitude,
            longitude: loc.coords.longitude,
          };
          setLocation(next);
          setRouteTrail((prev) => [...prev.slice(-(MAX_TRAIL_POINTS - 1)), next]);
          updateMetrics(next.latitude, next.longitude);
          if (followTruck) centerOnCoords(next);

          socketRef.current?.emit('driver_location_update', {
            shipmentId,
            lat: next.latitude,
            lng: next.longitude,
          });
        }
      );

      if (!isMountedRef.current) {
        sub.remove();
        return;
      }
      locationSubRef.current = sub;
    } catch (err: any) {
      setIsDriving(false);
      Alert.alert('GPS Error', err?.message || 'Could not start location tracking.');
    }
  };

  // ─── 3. CONFIRM DELIVERY & FINALIZE KHATA INVOICE ────────────────────────
  const handleConfirmDeliverySubmit = async () => {
    const weightNum = Number(receivedWeight);
    if (!Number.isFinite(weightNum) || weightNum <= 0) {
      return Alert.alert('Invalid Weight', 'Enter the final received weighbridge weight (> 0 KG).');
    }

    setSubmittingDelivery(true);
    try {
      await apiClient.post(MARK_DELIVERED_ENDPOINT, {
        shipmentId,
        receivedWeightKg: weightNum,
      });

      stopDriving();
      socketRef.current?.disconnect();
      setDeliverModalVisible(false);

      navigation.replace('ReviewForm', {
        revieweeId: sellerId,
        revieweeName: sellerName || 'the Seller',
        shipmentId,
        productName,
        roleContext: 'BUYER_TO_SELLER',
      });
    } catch (error: any) {
      Alert.alert(
        'Delivery Confirmation Failed',
        error?.response?.data?.error || 'Could not confirm delivery.'
      );
    } finally {
      setSubmittingDelivery(false);
    }
  };

  const callDriver = () => {
    if (driverPhone) {
      Linking.openURL(`tel:${driverPhone}`);
    } else {
      Alert.alert('Not Available', 'Driver phone number was not provided.');
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color="#0f172a" />
        </TouchableOpacity>

        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>Active Transit</Text>
          <View style={styles.statusPill}>
            <Animated.View
              style={[
                styles.dot,
                { opacity: pulseAnim, backgroundColor: isConnected ? '#10b981' : '#ef4444' },
              ]}
            />
            <Text style={styles.statusText}>
              {isConnected ? 'GPS LIVE' : 'RECONNECTING'}
            </Text>
          </View>
        </View>

        <TouchableOpacity onPress={callDriver} style={styles.callHeaderBtn}>
          <Ionicons name="call" size={18} color="#0ea5e9" />
        </TouchableOpacity>
      </View>

      {/* Map View */}
      <View style={styles.mapContainer}>
        <MapView
          ref={mapRef}
          style={styles.map}
          initialRegion={{ ...location, latitudeDelta: 0.04, longitudeDelta: 0.04 }}
          onPanDrag={() => setFollowTruck(false)}
        >
          {routeTrail.length > 1 && (
            <Polyline coordinates={routeTrail} strokeColor="#3b82f6" strokeWidth={4} />
          )}

          <Marker coordinate={location} anchor={{ x: 0.5, y: 0.5 }}>
            <View style={styles.truckMarker}>
              <MaterialCommunityIcons name="truck-fast" size={20} color="#fff" />
            </View>
          </Marker>

          <Marker coordinate={destination}>
            <View style={styles.warehouseMarker}>
              <MaterialCommunityIcons name="warehouse" size={20} color="#0f172a" />
            </View>
          </Marker>
        </MapView>

        {/* Recenter / Follow Truck Button */}
        <TouchableOpacity
          style={[styles.recenterBtn, followTruck && styles.recenterBtnActive]}
          onPress={() => {
            setFollowTruck(true);
            centerOnCoords(location);
          }}
        >
          <Ionicons name="locate" size={20} color={followTruck ? '#fff' : '#0f172a'} />
        </TouchableOpacity>
      </View>

      {/* Floating Dashboard Card */}
      <View style={styles.infoCard}>
        <View style={styles.etaContainer}>
          <View>
            <Text style={styles.etaLabel}>TRANSIT STATUS</Text>
            <Text style={styles.etaText}>
              {distanceRemaining === 'Arriving Now' ? 'Arriving' : 'In Transit'}
            </Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={styles.etaLabel}>DISTANCE</Text>
            <Text style={styles.distanceText}>{distanceRemaining}</Text>
          </View>
        </View>

        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
        </View>

        {/* Driver Info */}
        <View style={styles.driverInfoRow}>
          <View style={styles.driverAvatar}>
            <Text style={styles.driverAvatarText}>
              {driverName ? driverName.charAt(0).toUpperCase() : 'D'}
            </Text>
          </View>
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={styles.driverText} numberOfLines={1}>
              {driverName || 'Assigned Driver'}
            </Text>
            <Text style={styles.plateText}>{vehicleNumber || 'Vehicle TBD'}</Text>
          </View>
          <TouchableOpacity style={styles.callBtn} onPress={callDriver}>
            <Ionicons name="call" size={18} color="#fff" />
          </TouchableOpacity>
        </View>

        {/* GPS Broadcaster Toggle */}
        <TouchableOpacity
          style={[styles.testBtn, isDriving && styles.testBtnActive]}
          onPress={toggleDriving}
        >
          <Ionicons
            name={isDriving ? 'stop-circle-outline' : 'play-circle-outline'}
            size={18}
            color={isDriving ? '#059669' : '#64748b'}
          />
          <Text style={[styles.testBtnText, isDriving && { color: '#059669' }]}>
            {isDriving ? 'Broadcasting GPS (Tap to Stop)' : 'Simulate Driver GPS'}
          </Text>
        </TouchableOpacity>

        {/* Confirm Delivery */}
        <TouchableOpacity
          style={styles.deliveryBtn}
          onPress={() => setDeliverModalVisible(true)}
        >
          <Ionicons name="checkmark-done-circle-outline" size={20} color="#fff" />
          <Text style={styles.btnTextWhite}>Confirm Delivery &amp; Finalize Khata</Text>
        </TouchableOpacity>
      </View>

      {/* Confirm Delivery Weight Modal */}
      <Modal
        visible={deliverModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setDeliverModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text style={styles.modalTitle}>Confirm Cargo Arrival</Text>
                <Text style={styles.modalSub}>
                  Finalizes the provisional invoice to OPEN in your B2B Khata
                </Text>
              </View>
              <TouchableOpacity onPress={() => setDeliverModalVisible(false)}>
                <Ionicons name="close-circle" size={28} color="#94a3b8" />
              </TouchableOpacity>
            </View>

            <Text style={styles.inputLabel}>Final Weighbridge Weight (KG)</Text>
            <TextInput
              style={styles.input}
              keyboardType="decimal-pad"
              value={receivedWeight}
              onChangeText={setReceivedWeight}
              placeholder={
                dispatchedWeightKg ? `Dispatched: ${dispatchedWeightKg} kg` : 'Enter received KG'
              }
              placeholderTextColor="#94a3b8"
            />

            <TouchableOpacity
              style={[styles.confirmBtn, submittingDelivery && styles.btnDisabled]}
              onPress={handleConfirmDeliverySubmit}
              disabled={submittingDelivery}
            >
              {submittingDelivery ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.btnTextWhite}>Confirm Delivery</Text>
              )}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  fallbackCenter: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 10 },
  fallbackText: { fontSize: 15, color: '#64748b' },
  fallbackBtn: { backgroundColor: '#0f172a', paddingHorizontal: 20, paddingVertical: 12, borderRadius: 10 },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderColor: '#e2e8f0',
    zIndex: 10,
  },
  backBtn: { width: 40 },
  headerCenter: { flex: 1, alignItems: 'center' },
  headerTitle: { fontSize: 17, fontWeight: '800', color: '#0f172a', letterSpacing: -0.3 },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f1f5f9',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
    marginTop: 4,
  },
  dot: { width: 6, height: 6, borderRadius: 3, marginRight: 6 },
  statusText: { fontSize: 10, fontWeight: '700', color: '#475569', letterSpacing: 0.5 },
  callHeaderBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#e0f2fe',
    justifyContent: 'center',
    alignItems: 'center',
  },

  mapContainer: { flex: 1, position: 'relative' },
  map: { flex: 1 },
  recenterBtn: {
    position: 'absolute',
    top: 14,
    right: 14,
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#fff',
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 6,
  },
  recenterBtnActive: { backgroundColor: '#0f172a' },

  truckMarker: {
    backgroundColor: '#3b82f6',
    padding: 8,
    borderRadius: 20,
    borderWidth: 3,
    borderColor: '#fff',
    elevation: 6,
  },
  warehouseMarker: {
    backgroundColor: '#fff',
    padding: 8,
    borderRadius: 20,
    borderWidth: 3,
    borderColor: '#0f172a',
    elevation: 5,
  },

  infoCard: {
    position: 'absolute',
    bottom: Platform.OS === 'ios' ? 32 : 16,
    left: 16,
    right: 16,
    backgroundColor: '#fff',
    padding: 18,
    borderRadius: 22,
    shadowColor: '#0f172a',
    shadowOpacity: 0.14,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 14,
  },

  etaContainer: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 10 },
  etaLabel: { fontSize: 10, fontWeight: '800', color: '#94a3b8', letterSpacing: 0.5 },
  etaText: { fontSize: 19, fontWeight: '800', color: '#0f172a', marginTop: 2 },
  distanceText: { fontSize: 15, fontWeight: '700', color: '#2563eb', marginTop: 4 },

  progressTrack: {
    height: 6,
    backgroundColor: '#f1f5f9',
    borderRadius: 3,
    marginBottom: 16,
    overflow: 'hidden',
  },
  progressFill: { height: '100%', backgroundColor: '#10b981', borderRadius: 3 },

  driverInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    padding: 11,
    borderRadius: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  driverAvatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#e2e8f0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  driverAvatarText: { fontSize: 18, fontWeight: '800', color: '#475569' },
  driverText: { fontSize: 15, fontWeight: '800', color: '#0f172a' },
  plateText: { fontSize: 12, fontWeight: '600', color: '#64748b', marginTop: 2 },
  callBtn: {
    backgroundColor: '#0ea5e9',
    width: 42,
    height: 42,
    borderRadius: 21,
    justifyContent: 'center',
    alignItems: 'center',
  },

  testBtn: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    padding: 12,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    gap: 8,
  },
  testBtnActive: { backgroundColor: '#ecfdf5', borderColor: '#a7f3d0' },
  testBtnText: { color: '#64748b', fontWeight: '700', fontSize: 13 },

  deliveryBtn: {
    flexDirection: 'row',
    backgroundColor: '#0f172a',
    paddingVertical: 15,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  btnTextWhite: { color: '#fff', fontWeight: '800', fontSize: 14 },
  btnDisabled: { opacity: 0.55 },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'flex-end' },
  modalContent: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  modalTitle: { fontSize: 18, fontWeight: '800', color: '#0f172a' },
  modalSub: { fontSize: 12, color: '#64748b', marginTop: 2 },
  inputLabel: { fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 6 },
  input: {
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 15,
    color: '#0f172a',
    marginBottom: 16,
  },
  confirmBtn: {
    backgroundColor: '#16a34a',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
});