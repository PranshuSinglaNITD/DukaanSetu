import React, { useState, useRef, useEffect } from 'react';
import { StyleSheet, Text, View, TouchableOpacity, ActivityIndicator, Alert, ScrollView } from 'react-native';
import { Camera, CameraView } from 'expo-camera';
import * as ImageManipulator from 'expo-image-manipulator';
import * as FileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';

// Define the expected structure from the Qwen2-VL AI report
interface AIQualityReport {
  overall_purity_score: number;
  mandi_grade: string;
  estimated_moisture?: string;
  foreign_matter_percentage?: number;
  damaged_broken_percentage?: number;
  visual_observations?: string[];
  price_impact?: string;
}

// Define the incoming product details from the previous screen
interface ProductDetails {
  name: string;
  description?: string;
  category: string;
  mandiName?: string;
  price: number;
  unit?: string;
  stock: number;
  estimatedShelfLifeDays: number;
}

// Typing the navigation and route props
interface Props {
  navigation: any; 
  route: {
    params: {
      productDetails: ProductDetails;
    };
  };
}

const API_BASE_URL = 'https://eager-coats-begin.loca.lt/api';

export default function QualityCheckScreen({ navigation, route }: Props) {
  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [analyzing, setAnalyzing] = useState<boolean>(false);
  const [qualityReport, setQualityReport] = useState<AIQualityReport | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  
  const cameraRef = useRef<CameraView>(null);

  useEffect(() => {
    (async () => {
      const { status } = await Camera.requestCameraPermissionsAsync();
      setHasPermission(status === 'granted');
    })();
  }, []);

  const captureAndAnalyzeImage = async () => {
    if (!cameraRef.current) return;
    setAnalyzing(true);

    try {
      const photo = await cameraRef.current.takePictureAsync();
      
      if (!photo) throw new Error("Failed to capture photo");

      const resizedImage = await ImageManipulator.manipulateAsync(
        photo.uri,
        [{ resize: { width: 800 } }],
        { format: ImageManipulator.SaveFormat.JPEG, compress: 0.6 }
      );

      const imgB64 = await FileSystem.readAsStringAsync(resizedImage.uri, { 
        encoding: FileSystem.EncodingType.Base64 
      });

      const token = await SecureStore.getItemAsync('userToken');

      const response = await fetch(`${API_BASE_URL}/quality/analyze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'Bypass-Tunnel-Reminder': 'true'
        },
        body: JSON.stringify({ imageBase64: imgB64 })
      });
      
      // 1. Read it ONCE as raw text
      const rawText = await response.text();
      console.log("RAW BACKEND RESPONSE:", rawText);

      // 2. Safely check if the response is actually JSON
      if (!rawText.startsWith('{')) {
        Alert.alert("Server Error", `The server did not return valid data. Error: ${rawText.substring(0, 50)}`);
        setAnalyzing(false);
        return;
      }
      
      // 3. Parse the raw text we already extracted (Do NOT use response.json() here)
      const result = JSON.parse(rawText);

      if (result.success) {
        setQualityReport(result.data as AIQualityReport);
      } else {
        Alert.alert("Analysis Failed", result.message);
      }
    } catch (error) {
      console.error("Analysis Error:", error);
      Alert.alert("Error", "Could not connect to the AI quality engine.");
    } finally {
      setAnalyzing(false);
    }
  };

  const handlePublishListing = async () => {
    setSaving(true);
    try {
      const { productDetails } = route.params; 
      const token = await SecureStore.getItemAsync('userToken');

      const payload = {
        ...productDetails,
        aiQualityReport: qualityReport
      };

      const response = await fetch(`${API_BASE_URL}/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });

      // It is perfectly safe to use response.json() here because we did NOT call response.text() first
      const result = await response.json();

      if (result.status === 'success') {
        Alert.alert("Success!", "Product listed with AI Quality Certificate.");
        navigation.navigate('Dashboard');
      } else {
        Alert.alert("Publish Failed", result.error || "Could not save listing.");
      }
    } catch (error) {
      console.error("Save Error:", error);
      Alert.alert("Error", "Failed to save the listing to the database.");
    } finally {
      setSaving(false);
    }
  };

  if (hasPermission === null) return <View style={styles.container}><ActivityIndicator size="large" /></View>;
  if (hasPermission === false) return <Text>No access to camera</Text>;

  return (
    <View style={styles.container}>
      {qualityReport ? (
        <ScrollView contentContainerStyle={styles.reportContainer}>
          <View style={styles.certificateHeader}>
            <Text style={styles.verifiedBadge}>✓ AI Verified Inspection</Text>
            <Text style={styles.reportTitle}>Mandi Quality Certificate</Text>
          </View>

          <View style={styles.scoreCard}>
            <Text style={styles.scoreLabel}>Overall Purity</Text>
            <Text style={[
              styles.scoreValue, 
              { color: qualityReport.overall_purity_score > 90 ? '#28a745' : '#ffc107' }
            ]}>
              {qualityReport.overall_purity_score}%
            </Text>
            <Text style={styles.mandiGrade}>Grade: {qualityReport.mandi_grade}</Text>
          </View>

          <View style={styles.metricsBox}>
            <Text style={styles.metricRow}>💧 Moisture: {qualityReport.estimated_moisture || 'N/A'}</Text>
            <Text style={styles.metricRow}>🪨 Foreign Matter: {qualityReport.foreign_matter_percentage ?? 0}%</Text>
            <Text style={styles.metricRow}>🌾 Broken Grains: {qualityReport.damaged_broken_percentage ?? 0}%</Text>
          </View>

          {qualityReport.price_impact && (
            <View style={styles.insightBox}>
              <Text style={styles.insightTitle}>Market Impact:</Text>
              <Text style={styles.insightText}>{qualityReport.price_impact}</Text>
            </View>
          )}

          <TouchableOpacity 
            style={[styles.button, { marginTop: 20 }]} 
            onPress={handlePublishListing}
            disabled={saving}
          >
            {saving ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.buttonText}>Publish Listing to Market</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity style={styles.secondaryButton} onPress={() => setQualityReport(null)}>
            <Text style={styles.secondaryButtonText}>Retake Photo</Text>
          </TouchableOpacity>
        </ScrollView>
      ) : (
        <CameraView style={styles.camera} facing='back' ref={cameraRef}>
          <View style={styles.overlay}>
            <View style={styles.targetBox} />
            <Text style={styles.instructionText}>Place a handful of grain flat inside the box</Text>
          </View>

          <View style={styles.controls}>
            {analyzing ? (
              <View style={styles.analyzingState}>
                <ActivityIndicator size="large" color="#00ff00" />
                <Text style={styles.analyzingText}>AI analyzing Mandi FAQ parameters...</Text>
              </View>
            ) : (
              <TouchableOpacity style={styles.captureButton} onPress={captureAndAnalyzeImage}>
                <View style={styles.captureButtonInner} />
              </TouchableOpacity>
            )}
          </View>
        </CameraView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f4f4f4' },
  camera: { flex: 1, justifyContent: 'space-between' },
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  targetBox: { width: 280, height: 280, borderWidth: 2, borderColor: '#00ff00', borderStyle: 'dashed', backgroundColor: 'rgba(0,255,0,0.1)', borderRadius: 10 },
  instructionText: { color: '#fff', marginTop: 20, fontSize: 16, fontWeight: 'bold', backgroundColor: 'rgba(0,0,0,0.7)', padding: 12, borderRadius: 8, overflow: 'hidden' },
  controls: { paddingBottom: 40, alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.5)' },
  captureButton: { width: 80, height: 80, borderRadius: 40, backgroundColor: 'rgba(255,255,255,0.3)', justifyContent: 'center', alignItems: 'center', marginBottom: 20 },
  captureButtonInner: { width: 65, height: 65, borderRadius: 32.5, backgroundColor: '#fff' },
  analyzingState: { alignItems: 'center', padding: 20 },
  analyzingText: { color: '#00ff00', marginTop: 15, fontSize: 16, fontWeight: 'bold' },
  reportContainer: { padding: 20, paddingTop: 60, flexGrow: 1, backgroundColor: '#fff' },
  certificateHeader: { alignItems: 'center', marginBottom: 30 },
  verifiedBadge: { color: '#28a745', fontWeight: 'bold', fontSize: 16, backgroundColor: '#e8f5e9', paddingHorizontal: 15, paddingVertical: 5, borderRadius: 20, overflow: 'hidden' },
  reportTitle: { fontSize: 24, fontWeight: 'bold', color: '#333', marginTop: 10 },
  scoreCard: { backgroundColor: '#f8f9fa', padding: 25, borderRadius: 15, alignItems: 'center', marginBottom: 20, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 10, elevation: 2 },
  scoreLabel: { fontSize: 16, color: '#666', textTransform: 'uppercase', letterSpacing: 1 },
  scoreValue: { fontSize: 56, fontWeight: 'bold', marginVertical: 5 },
  mandiGrade: { fontSize: 20, fontWeight: '600', color: '#333' },
  metricsBox: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#eee', borderRadius: 12, padding: 20, marginBottom: 20 },
  metricRow: { fontSize: 16, color: '#444', marginBottom: 12, fontWeight: '500' },
  insightBox: { backgroundColor: '#e3f2fd', padding: 20, borderRadius: 12, marginBottom: 30 },
  insightTitle: { fontWeight: 'bold', color: '#1565c0', marginBottom: 8, fontSize: 16 },
  insightText: { color: '#1e88e5', fontSize: 15, lineHeight: 22 },
  button: { backgroundColor: '#208AEF', padding: 18, borderRadius: 12, alignItems: 'center' },
  buttonText: { color: 'white', fontSize: 18, fontWeight: 'bold' },
  secondaryButton: { padding: 18, borderRadius: 12, alignItems: 'center', marginTop: 10 },
  secondaryButtonText: { color: '#666', fontSize: 16, fontWeight: '600' }
});