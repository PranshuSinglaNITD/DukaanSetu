import React, { useState, useRef, useContext } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
  Image,
  ScrollView,
  Platform,
  KeyboardAvoidingView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import NetInfo from '@react-native-community/netinfo';
import { Ionicons } from '@expo/vector-icons';
import { AuthContext } from '../context/AuthContext';
import apiClient from '../api/client';
import { SyncManager } from '../utils/SyncManager';

type TextInputRef = React.ComponentRef<typeof TextInput>;

const SAFFRON = '#f97316';
const NAVY = '#1e293b';

// Aligned with MarketplaceScreen.tsx and products.controller.js VALID_UNITS
const CATEGORIES = ['Grains', 'Pulses', 'Oilseeds', 'Vegetables', 'Spices', 'Sugar', 'Other'];
const UNITS = ['KG', 'QUINTAL', 'TON', 'BAG', 'CRATE', 'LITER', 'PIECE'] as const;

interface AiQualityReport {
  overall_purity_score: number;
  mandi_grade: string;
  estimated_moisture?: string;
  foreign_matter_percentage?: number;
  damaged_broken_percentage?: number;
  visual_observations?: string[];
  price_impact?: string;
}

const normalizeAiCategory = (raw?: string): string | null => {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === 'oil' || cleaned === 'oils') return 'Oilseeds';
  const match = CATEGORIES.find((c) => c.toLowerCase() === cleaned);
  return match || null;
};

const extractValidQualityReport = (analysis: any): AiQualityReport | null => {
  if (!analysis || typeof analysis !== 'object') return null;
  const candidate = analysis.aiQualityReport ?? analysis;

  const purity = Number(candidate?.overall_purity_score);
  const grade = typeof candidate?.mandi_grade === 'string' ? candidate.mandi_grade.trim() : '';

  if (!Number.isFinite(purity) || purity < 0 || purity > 100 || !grade) {
    return null;
  }

  const report: AiQualityReport = {
    overall_purity_score: purity,
    mandi_grade: grade,
  };

  if (candidate.estimated_moisture !== undefined && candidate.estimated_moisture !== null) {
    report.estimated_moisture = String(candidate.estimated_moisture);
  }
  const fm = Number(candidate.foreign_matter_percentage);
  if (candidate.foreign_matter_percentage !== undefined && Number.isFinite(fm) && fm >= 0 && fm <= 100) {
    report.foreign_matter_percentage = fm;
  }
  const db = Number(candidate.damaged_broken_percentage);
  if (candidate.damaged_broken_percentage !== undefined && Number.isFinite(db) && db >= 0 && db <= 100) {
    report.damaged_broken_percentage = db;
  }
  if (Array.isArray(candidate.visual_observations)) {
    report.visual_observations = candidate.visual_observations.map(String).filter(Boolean);
  }
  if (typeof candidate.price_impact === 'string' && candidate.price_impact.trim()) {
    report.price_impact = candidate.price_impact.trim();
  }

  return report;
};

const getExtensionFromMime = (mimeType: string) => {
  if (mimeType.includes('png')) return 'png';
  if (mimeType.includes('webp')) return 'webp';
  return 'jpg';
};

export default function AddProductScreen({ navigation }: any) {
  // @ts-ignore
  const { user } = useContext(AuthContext);
  const isRetailer = String(user?.role || '').toUpperCase() === 'RETAILER';

  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [mandiName, setMandiName] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('');
  const [unit, setUnit] = useState<(typeof UNITS)[number]>('KG');
  const [shelfLife, setShelfLife] = useState('');

  const [image, setImage] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [aiQualityReport, setAiQualityReport] = useState<AiQualityReport | null>(null);
  const [aiNotice, setAiNotice] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const mandiRef = useRef<TextInputRef>(null);
  const priceRef = useRef<TextInputRef>(null);
  const stockRef = useRef<TextInputRef>(null);
  const shelfLifeRef = useRef<TextInputRef>(null);
  const descRef = useRef<TextInputRef>(null);

  const clearErr = (k: string) =>
    setErrors((p) => {
      if (!p[k]) return p;
      const n = { ...p };
      delete n[k];
      return n;
    });

  const handleAssetSelected = (asset: ImagePicker.ImagePickerAsset) => {
    setImage(asset);
    setAiQualityReport(null);
    setAiNotice(null);
    clearErr('image');
    if (asset.base64) {
      analyzeImage(asset.base64, asset.mimeType || 'image/jpeg');
    }
  };

  const pickFromGallery = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission Required', 'Allow photo library access to upload a product image.');
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      quality: 0.7,
      base64: true,
    });

    if (!result.canceled && result.assets[0]) {
      handleAssetSelected(result.assets[0]);
    }
  };

  const takePhoto = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission Required', 'Allow camera access to capture your grain lot.');
      return;
    }

    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      quality: 0.7,
      base64: true,
    });

    if (!result.canceled && result.assets[0]) {
      handleAssetSelected(result.assets[0]);
    }
  };

  const promptImageSource = () => {
    Alert.alert('Add Product Photo', 'Choose a source for grain inspection and listing', [
      { text: 'Take Photo', onPress: takePhoto },
      { text: 'Choose from Gallery', onPress: pickFromGallery },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const analyzeImage = async (base64Str: string, mimeType: string) => {
    setIsAnalyzing(true);
    setAiNotice(null);

    try {
      const response = await apiClient.post('/products/analyze-image', {
        imageBase64: base64Str,
        mimeType,
      });

      const analysis = response.data?.analysis;
      if (!analysis) {
        setAiNotice('AI could not parse this photo. Please fill in details manually.');
        return;
      }

      const { suggestedName, category: aiCat, estimatedShelfLifeDays } = analysis;

      if (suggestedName) {
        setName(String(suggestedName).trim());
        clearErr('name');
      }
      const mappedCat = normalizeAiCategory(aiCat);
      if (mappedCat) {
        setCategory(mappedCat);
        clearErr('category');
      }
      const days = Math.round(Number(estimatedShelfLifeDays));
      if (Number.isFinite(days) && days >= 1 && days <= 1095) {
        setShelfLife(String(days));
        clearErr('shelfLife');
      }

      const report = extractValidQualityReport(analysis);
      if (report) {
        setAiQualityReport(report);
        setAiNotice(`AI auto-filled details and attached ${report.mandi_grade} quality report.`);
      } else {
        setAiNotice('AI auto-filled basic details. No full quality report was returned.');
      }
    } catch (err: any) {
      console.warn('Vision API Error:', err?.response?.data?.error || err?.message);
      setAiNotice('AI scan unavailable right now. You can enter listing details manually.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const validate = () => {
    const e: Record<string, string> = {};
    if (!image) e.image = 'Product photo is required';
    if (name.trim().length < 2) e.name = 'Product name must be at least 2 characters';
    if (!category) e.category = 'Select a category';

    const priceNum = Number(price);
    if (!price.trim() || !Number.isFinite(priceNum) || priceNum <= 0) {
      e.price = 'Enter a valid price greater than 0';
    }

    const stockNum = Number(stock);
    if (!stock.trim() || !Number.isFinite(stockNum) || stockNum <= 0) {
      e.stock = 'Enter valid stock quantity greater than 0';
    }

    const daysNum = Number(shelfLife);
    if (
      !shelfLife.trim() ||
      !Number.isInteger(daysNum) ||
      daysNum < 1 ||
      daysNum > 1095
    ) {
      e.shelfLife = 'Enter whole days between 1 and 1095';
    }

    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSubmit = async () => {
    if (isRetailer) {
      Alert.alert('Access Denied', 'Retailers cannot create wholesale Mandi listings.');
      return;
    }
    if (isAnalyzing) return;
    if (!validate() || !image) return;

    setLoading(true);

    const mimeType = image.mimeType || 'image/jpeg';
    const fileName = image.fileName || `product.${getExtensionFromMime(mimeType)}`;

    const productPayload = {
      name: name.trim(),
      category,
      mandiName: mandiName.trim() || undefined,
      description: description.trim() || undefined,
      price: String(Number(price)),
      stock: String(Number(stock)),
      unit,
      estimatedShelfLifeDays: String(parseInt(shelfLife, 10)),
      aiQualityReport: aiQualityReport ? JSON.stringify(aiQualityReport) : undefined,
      imageUri: image.uri,
      mimeType,
      fileName,
      isMultipart: true,
    };

    const queueOffline = async (title: string, msg: string) => {
      await SyncManager.addJobToQueue('/products/create', productPayload);
      Alert.alert(title, msg, [{ text: 'OK', onPress: () => navigation.navigate('Landing') }]);
    };

    try {
      const networkState = await NetInfo.fetch();

      if (networkState.isConnected === false) {
        await queueOffline(
          'Saved Offline',
          `${productPayload.name} is queued locally and will upload once your connection returns.`
        );
        return;
      }

      const formData = new FormData();
      formData.append('name', productPayload.name);
      formData.append('category', productPayload.category);
      if (productPayload.mandiName) formData.append('mandiName', productPayload.mandiName);
      if (productPayload.description) formData.append('description', productPayload.description);
      formData.append('price', productPayload.price);
      formData.append('stock', productPayload.stock);
      formData.append('unit', productPayload.unit);
      formData.append('estimatedShelfLifeDays', productPayload.estimatedShelfLifeDays);
      if (productPayload.aiQualityReport) {
        formData.append('aiQualityReport', productPayload.aiQualityReport);
      }
      formData.append('images', {
        uri: productPayload.imageUri,
        name: productPayload.fileName,
        type: productPayload.mimeType,
      } as any);

      await apiClient.post('/products/create', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      Alert.alert('Listed!', `${productPayload.name} added to Mandi.`, [
        { text: 'OK', onPress: () => navigation.goBack() },
      ]);
    } catch (err: any) {
      // Queue ONLY on genuine network/timeout errors (no HTTP response from server)
      if (!err?.response || err.code === 'ECONNABORTED') {
        await queueOffline(
          'Network Timeout',
          `${productPayload.name} saved to offline queue and will retry automatically.`
        );
        return;
      }

      const data = err.response.data;
      const zodDetails = Array.isArray(data?.details)
        ? data.details.map((d: any) => d?.message).filter(Boolean).join('\n')
        : '';
      Alert.alert('Listing Failed', zodDetails || data?.error || 'Could not create listing.');
    } finally {
      setLoading(false);
    }
  };

  if (isRetailer) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={styles.blockedWrap}>
          <Ionicons name="lock-closed-outline" size={44} color="#94a3b8" />
          <Text style={styles.blockedTitle}>Seller Feature Only</Text>
          <Text style={styles.blockedText}>
            Only Farmers and Wholesalers can enlist bulk produce on the Mandi marketplace.
          </Text>
          <TouchableOpacity style={styles.blockedBtn} onPress={() => navigation.goBack()}>
            <Text style={styles.submitText}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Header */}
          <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
            <Ionicons name="arrow-back" size={20} color={NAVY} />
            <Text style={styles.backText}>Back</Text>
          </TouchableOpacity>
          <Text style={styles.title}>List a Product</Text>
          <Text style={styles.subtitle}>Add a wholesale lot to the live Mandi feed</Text>

          {/* Image Picker */}
          <TouchableOpacity
            style={[styles.imagePicker, errors.image && styles.inputError]}
            onPress={promptImageSource}
            activeOpacity={0.8}
            disabled={isAnalyzing}
          >
            {image ? (
              <>
                <Image source={{ uri: image.uri }} style={styles.imagePreview} />
                <View style={styles.imageOverlay}>
                  {isAnalyzing ? (
                    <>
                      <ActivityIndicator color="#fff" size="small" />
                      <Text style={styles.imageOverlayText}>Inspecting Grain &amp; Auto-Filling...</Text>
                    </>
                  ) : (
                    <>
                      <Ionicons name="camera" size={20} color="#fff" />
                      <Text style={styles.imageOverlayText}>Change Photo</Text>
                    </>
                  )}
                </View>
              </>
            ) : (
              <View style={styles.imagePlaceholder}>
                <Ionicons name="camera-outline" size={36} color="#94a3b8" />
                <Text style={styles.imagePlaceholderText}>Tap to Capture or Upload Lot Photo</Text>
                <Text style={styles.imagePlaceholderSub}>Auto-fills grade, moisture &amp; shelf life</Text>
              </View>
            )}
          </TouchableOpacity>
          {errors.image && <Text style={styles.errText}>{errors.image}</Text>}

          {aiNotice && <Text style={styles.aiNoticeText}>{aiNotice}</Text>}

          {/* Attached AI Quality Certificate Preview */}
          {aiQualityReport && (
            <View style={styles.certCard}>
              <View style={styles.certHeader}>
                <View style={styles.certTitleRow}>
                  <Ionicons name="shield-checkmark" size={16} color="#059669" />
                  <Text style={styles.certTitle}>
                    AI Quality Cert: {aiQualityReport.mandi_grade}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setAiQualityReport(null)}>
                  <Text style={styles.certRemove}>Remove</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.certMeta}>
                Purity: {aiQualityReport.overall_purity_score}%
                {aiQualityReport.estimated_moisture
                  ? ` • Moisture: ${aiQualityReport.estimated_moisture}`
                  : ''}
                {aiQualityReport.damaged_broken_percentage !== undefined
                  ? ` • Broken: ${aiQualityReport.damaged_broken_percentage}%`
                  : ''}
              </Text>
              {aiQualityReport.price_impact ? (
                <Text style={styles.certSub}>Price impact: {aiQualityReport.price_impact}</Text>
              ) : null}
            </View>
          )}

          {/* Product Name */}
          <View style={styles.fieldWrap}>
            <Text style={styles.label}>Product Name *</Text>
            <TextInput
              style={[styles.input, errors.name && styles.inputError]}
              placeholder="e.g. Sharbati Wheat, 1121 Basmati"
              placeholderTextColor="#94a3b8"
              value={name}
              onChangeText={(t) => {
                setName(t);
                clearErr('name');
              }}
              returnKeyType="next"
              onSubmitEditing={() => mandiRef.current?.focus()}
              autoCapitalize="words"
            />
            {errors.name && <Text style={styles.errText}>{errors.name}</Text>}
          </View>

          {/* Category Chips */}
          <View style={styles.fieldWrap}>
            <Text style={styles.label}>Category *</Text>
            <View style={styles.chips}>
              {CATEGORIES.map((c) => (
                <TouchableOpacity
                  key={c}
                  style={[styles.chip, category === c && styles.chipActive]}
                  onPress={() => {
                    setCategory(c);
                    clearErr('category');
                  }}
                >
                  <Text style={[styles.chipText, category === c && styles.chipTextActive]}>{c}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {errors.category && <Text style={styles.errText}>{errors.category}</Text>}
          </View>

          {/* Mandi Name */}
          <View style={styles.fieldWrap}>
            <Text style={styles.label}>Mandi Name (Optional)</Text>
            <TextInput
              ref={mandiRef}
              style={styles.input}
              placeholder="e.g. Karnal Anaj Mandi, Ferozepur Mandi"
              placeholderTextColor="#94a3b8"
              value={mandiName}
              onChangeText={setMandiName}
              returnKeyType="next"
              onSubmitEditing={() => priceRef.current?.focus()}
              autoCapitalize="words"
            />
          </View>

          {/* Unit Chips (Full Width Row) */}
          <View style={styles.fieldWrap}>
            <Text style={styles.label}>Unit *</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={styles.unitChipsRow}>
                {UNITS.map((u) => (
                  <TouchableOpacity
                    key={u}
                    style={[styles.chip, unit === u && styles.chipActive]}
                    onPress={() => setUnit(u)}
                  >
                    <Text style={[styles.chipText, unit === u && styles.chipTextActive]}>{u}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
          </View>

          {/* Price + Stock Row */}
          <View style={styles.row}>
            <View style={[styles.fieldWrap, styles.flex]}>
              <Text style={styles.label}>Price / {unit} *</Text>
              <View style={[styles.inputRow, errors.price && styles.inputError]}>
                <Text style={styles.prefix}>₹</Text>
                <TextInput
                  ref={priceRef}
                  style={styles.inputInner}
                  placeholder="0.00"
                  placeholderTextColor="#94a3b8"
                  keyboardType="decimal-pad"
                  value={price}
                  onChangeText={(t) => {
                    setPrice(t);
                    clearErr('price');
                  }}
                  returnKeyType="next"
                  onSubmitEditing={() => stockRef.current?.focus()}
                />
              </View>
              {errors.price && <Text style={styles.errText}>{errors.price}</Text>}
            </View>

            <View style={[styles.fieldWrap, styles.flex, { marginLeft: 12 }]}>
              <Text style={styles.label}>Stock ({unit}) *</Text>
              <View style={[styles.inputRow, errors.stock && styles.inputError]}>
                <Ionicons name="cube-outline" size={16} color="#94a3b8" style={{ marginRight: 6 }} />
                <TextInput
                  ref={stockRef}
                  style={styles.inputInner}
                  placeholder={`Qty in ${unit}`}
                  placeholderTextColor="#94a3b8"
                  keyboardType="decimal-pad"
                  value={stock}
                  onChangeText={(t) => {
                    setStock(t);
                    clearErr('stock');
                  }}
                  returnKeyType="next"
                  onSubmitEditing={() => shelfLifeRef.current?.focus()}
                />
              </View>
              {errors.stock && <Text style={styles.errText}>{errors.stock}</Text>}
            </View>
          </View>

          {/* Shelf Life */}
          <View style={styles.fieldWrap}>
            <Text style={styles.label}>Shelf Life (Whole Days) *</Text>
            <View style={[styles.inputRow, errors.shelfLife && styles.inputError]}>
              <Ionicons
                name="calendar-outline"
                size={16}
                color={isAnalyzing ? SAFFRON : '#94a3b8'}
                style={{ marginRight: 8 }}
              />
              <TextInput
                ref={shelfLifeRef}
                style={styles.inputInner}
                placeholder={isAnalyzing ? 'AI is calculating...' : 'Days until expiry (1–1095)'}
                placeholderTextColor="#94a3b8"
                keyboardType="number-pad"
                value={shelfLife}
                onChangeText={(t) => {
                  setShelfLife(t.replace(/\D/g, ''));
                  clearErr('shelfLife');
                }}
                returnKeyType="next"
                onSubmitEditing={() => descRef.current?.focus()}
              />
            </View>
            {errors.shelfLife && <Text style={styles.errText}>{errors.shelfLife}</Text>}
          </View>

          {/* Description */}
          <View style={styles.fieldWrap}>
            <Text style={styles.label}>Lot Notes / Packaging (Optional)</Text>
            <TextInput
              ref={descRef}
              style={[styles.input, { minHeight: 74, textAlignVertical: 'top' }]}
              multiline
              placeholder="e.g. Cleaned lot, packed in 50kg PP sacks, loading available"
              placeholderTextColor="#94a3b8"
              value={description}
              onChangeText={setDescription}
            />
          </View>

          {/* Submit */}
          <TouchableOpacity
            style={[styles.submitBtn, (loading || isAnalyzing) && styles.submitBtnDisabled]}
            onPress={handleSubmit}
            disabled={loading || isAnalyzing}
            activeOpacity={0.85}
          >
            {loading ? (
              <View style={styles.loadRow}>
                <ActivityIndicator color="#fff" size="small" />
                <Text style={styles.submitText}> Listing…</Text>
              </View>
            ) : isAnalyzing ? (
              <View style={styles.loadRow}>
                <ActivityIndicator color="#fff" size="small" />
                <Text style={styles.submitText}> Running AI Check…</Text>
              </View>
            ) : (
              <Text style={styles.submitText}>List on Mandi →</Text>
            )}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f1f5f9' },
  flex: { flex: 1 },
  scroll: { padding: 20, paddingBottom: 48 },

  blockedWrap: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 28, gap: 10 },
  blockedTitle: { fontSize: 20, fontWeight: '800', color: NAVY },
  blockedText: { fontSize: 14, color: '#64748b', textAlign: 'center', lineHeight: 20 },
  blockedBtn: {
    marginTop: 8,
    backgroundColor: NAVY,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 12,
  },

  backBtn: { flexDirection: 'row', alignItems: 'center', marginBottom: 14, gap: 6 },
  backText: { fontSize: 14, fontWeight: '600', color: '#64748b' },
  title: { fontSize: 26, fontWeight: '800', color: NAVY, letterSpacing: -0.5 },
  subtitle: { fontSize: 13, color: '#64748b', marginBottom: 18 },

  // Image
  imagePicker: {
    height: 180,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#f8fafc',
    borderWidth: 1.5,
    borderColor: '#e2e8f0',
    borderStyle: 'dashed',
    marginBottom: 6,
  },
  imagePreview: { width: '100%', height: '100%' },
  imageOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.38)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  imageOverlayText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  imagePlaceholder: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 16 },
  imagePlaceholderText: { fontSize: 15, fontWeight: '700', color: '#475569', textAlign: 'center' },
  imagePlaceholderSub: { fontSize: 12, color: '#94a3b8', textAlign: 'center' },

  aiNoticeText: { fontSize: 12, color: '#475569', fontWeight: '600', marginBottom: 10 },

  certCard: {
    backgroundColor: '#ecfdf5',
    borderWidth: 1,
    borderColor: '#a7f3d0',
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  certHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  certTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 },
  certTitle: { fontSize: 13, fontWeight: '800', color: '#065f46' },
  certRemove: { fontSize: 12, fontWeight: '700', color: '#dc2626' },
  certMeta: { fontSize: 12, fontWeight: '600', color: '#047857' },
  certSub: { fontSize: 11, color: '#065f46', marginTop: 3 },

  // Fields
  fieldWrap: { marginBottom: 16 },
  label: { fontSize: 13, fontWeight: '700', color: '#374151', marginBottom: 6, letterSpacing: 0.2 },
  input: {
    backgroundColor: '#fff',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#e2e8f0',
    fontSize: 15,
    color: NAVY,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#e2e8f0',
    paddingHorizontal: 12,
    minHeight: 50,
  },
  inputInner: { flex: 1, fontSize: 15, color: NAVY, paddingVertical: Platform.OS === 'ios' ? 12 : 8 },
  inputError: { borderColor: '#ef4444', backgroundColor: '#fff5f5' },
  prefix: { fontSize: 16, fontWeight: '700', color: '#475569', marginRight: 6 },
  errText: { fontSize: 12, color: '#ef4444', marginTop: 4, marginLeft: 2 },

  // Chips
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  unitChipsRow: { flexDirection: 'row', gap: 8, paddingRight: 16 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: '#e2e8f0',
    backgroundColor: '#f8fafc',
  },
  chipActive: { backgroundColor: '#fff7ed', borderColor: SAFFRON },
  chipText: { fontSize: 12, fontWeight: '700', color: '#64748b' },
  chipTextActive: { color: SAFFRON },

  row: { flexDirection: 'row', alignItems: 'flex-start' },

  // Submit
  submitBtn: {
    backgroundColor: SAFFRON,
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 8,
    shadowColor: SAFFRON,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 6,
  },
  submitBtnDisabled: { backgroundColor: '#fdba74', shadowOpacity: 0.1 },
  submitText: { color: '#fff', fontSize: 17, fontWeight: '800', letterSpacing: 0.3 },
  loadRow: { flexDirection: 'row', alignItems: 'center' },
});